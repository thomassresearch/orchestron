from __future__ import annotations

import asyncio
from io import BytesIO
import json
import os
from pathlib import Path
import zipfile

from fastapi.testclient import TestClient
import mido
from pydantic import ValidationError
import pytest

from backend.app.models.export import (
    OFFLINE_CSD_EXPORT_MAX_MIDI_EVENTS,
    OFFLINE_CSD_EXPORT_MAX_PLAYBACK_STEPS,
    PerformanceCsdExportRequest,
)
from backend.app.models.patch import (
    MAX_GEN_ARGUMENT_COUNT,
    MAX_GEN_RAW_ARG_TOKEN_LENGTH,
    MAX_GEN_TABLE_SIZE,
)
from backend.app.services import performance_export_service
from backend.tests.csound_test_support import orc_code_lines
from backend.app.services.gen_asset_service import GenAssetService
from backend.app.services.persisted_json_limits import PERSISTED_JSON_REQUEST_OVERHEAD_BYTES
from backend.app.services.performance_export_service import (
    OfflineMidiExportBudgetExceededError,
    OfflineMidiExportTimeoutError,
    PerformanceExportService,
)
from backend.tests.api_test_support import (
    _always_on_effect_patch_payload,
    _always_on_effect_with_outlets_patch_payload,
    _audio_outlet_only_source_patch_payload,
    _audio_source_patch_payload,
    _audio_source_patch_payload_with_outlet_names,
    _client,
    _create_running_session,
    _minimal_patch_payload,
    _sequencer_config,
    _sequencer_timing,
)
from backend.tests.stk_test_support import STK_CONTROLLERS
from backend.app.services.arpeggiator_migration import migrate_arpeggiators
from backend.app.services.sequencer_timing_migration import migrate_sequencer_timing
from backend.app.services.sequencer_runtime_constants import TRANSPORT_SUBUNITS_PER_STEP


def test_renderer_baseline_keeps_single_worker_and_canonical_compile(tmp_path, monkeypatch):
    from backend.app.engine.csound_worker import CsoundWorker

    monkeypatch.delenv("VISUALCSOUND_REALTIME_RENDERER", raising=False)
    with _client(tmp_path) as client:
        session = _create_running_session(client, patch_name="Single renderer baseline")
        runtime = client.app.state.container.session_service._sessions[session]
        assert type(runtime.worker) is CsoundWorker
        assert runtime.worker.audio_output_mode == "browser_clock"
        assert "<CsoundSynthesizer>" in runtime.compile_artifact.csd
        assert not any("partition" in key.lower() for key in runtime.compile_artifact.manifest)
        assert client.post(f"/api/sessions/{session}/stop").status_code == 200
        assert client.post(f"/api/sessions/{session}/start").status_code == 200
        assert type(runtime.worker) is CsoundWorker


def test_parallel_ten_minute_evidence_for_another_build_keeps_canonical_fallback(tmp_path, monkeypatch):
    from dataclasses import replace
    from backend.tests.session_parallel_support import options, create_session
    from backend.tests.test_render_qualification import evidence

    first = replace(evidence(), single_underruns=727)
    assert first.rejection() is None  # Revised numeric gate alone never authorizes a build.
    records = (first, replace(first, workload="heavy-b", artifact_hash="other"))
    settings = replace(options("auto", qualified_opt_in=False), qualifications=records)
    with _client(tmp_path, renderer_options=settings) as client:
        monkeypatch.setenv("VISUALCSOUND_FORCE_MOCK_ENGINE", "false")
        identity = create_session(client)
        runtime = client.app.state.container.session_service._sessions[identity]
        info = client.get(f"/api/sessions/{identity}").json()["renderer"]
        assert info["selected"] == "single" and not info["qualified"]
        assert info["fallback_reason"] == "parallel_not_qualified"
        assert not runtime.worker._coordinator.process_ids
        assert runtime.worker._coordinator.shared_memory_name is None
        assert "<CsoundSynthesizer>" in runtime.compile_artifact.csd
        assert client.delete(f"/api/sessions/{identity}").status_code == 204


def test_parallel_start_with_local_delay_trigger_and_minimum(tmp_path, monkeypatch):
    from backend.app.models.patch import NodeInstance
    from backend.tests.render_plan_support import planner_inputs
    from backend.tests.session_parallel_support import create_session, options

    inputs = planner_inputs("two")
    effect = next(t.patch.graph for t in inputs[0] if t.assignment_id == "delay0")
    delay = next(node for node in effect.nodes if node.id == "delay")
    delay.opcode = "delay1"
    delay.params = {}
    effect.nodes.extend([NodeInstance(id="trigger", opcode="changed2"),
                         NodeInstance(id="minimum", opcode="min")])
    with _client(tmp_path, renderer_options=options()) as client:
        monkeypatch.setenv("VISUALCSOUND_FORCE_MOCK_ENGINE", "false")
        identity = create_session(client, inputs=inputs)
        info = client.get(f"/api/sessions/{identity}").json()["renderer"]
        assert info["selected"] == "parallel", info
        assert client.delete(f"/api/sessions/{identity}").status_code == 204


def test_parallel_start_in_global_cgroup_root(tmp_path, monkeypatch):
    from dataclasses import replace
    from backend.app.engine.render_capacity import RenderAdmission
    from backend.tests.session_parallel_support import options, create_session
    from backend.tests.test_render_capacity import v2, detect

    files = v2()
    files["/proc/self/cgroup"] = "0::/\n"
    for name in ("cpu.max", "memory.max", "memory.high", "memory.current"):
        del files["/cg/" + name]
    admission = RenderAdmission(lambda: detect(files))
    with _client(tmp_path, renderer_options=replace(options(), admission=admission)) as client:
        monkeypatch.setenv("VISUALCSOUND_FORCE_MOCK_ENGINE", "false")
        identity = create_session(client)
        info = client.get(f"/api/sessions/{identity}").json()["renderer"]
        assert info["selected"] == "parallel", info
        assert info["capacity_known"] and info["effective_cpus"] == 12
        assert client.delete(f"/api/sessions/{identity}").status_code == 204
    assert not admission.leases


def test_parallel_cpu_placement_denial_preserves_single_fallback(tmp_path, monkeypatch):
    from backend.app.engine import parallel_csound_renderer
    from backend.app.engine.render_cpu_placement import RenderCpuPlacement
    from backend.tests.session_parallel_support import options, create_session

    placement = RenderCpuPlacement(lambda: set())
    monkeypatch.setattr(parallel_csound_renderer, "PROCESS_RENDER_CPU_PLACEMENT", placement)
    with _client(tmp_path, renderer_options=options("auto")) as client:
        monkeypatch.setenv("VISUALCSOUND_FORCE_MOCK_ENGINE", "false")
        identity = create_session(client)
        runtime = client.app.state.container.session_service._sessions[identity]
        info = client.get(f"/api/sessions/{identity}").json()["renderer"]
        assert info["selected"] == "single"
        assert "Insufficient distinct allowed CPUs" in info["fallback_reason"]
        assert not runtime.worker._coordinator.process_ids
        assert runtime.worker._coordinator.shared_memory_name is None
        assert not placement._owners
        assert client.delete(f"/api/sessions/{identity}").status_code == 204


@pytest.mark.parametrize("mode", ["auto", "parallel"])
def test_parallel_capacity_denial_starts_no_children_and_preserves_canonical(tmp_path, monkeypatch, mode):
    from dataclasses import replace
    from backend.app.engine.render_capacity import MIB, RenderAdmission, RenderCapacity
    from backend.tests.session_parallel_support import options, create_session

    monkeypatch.setenv("VISUALCSOUND_FORCE_MOCK_ENGINE", "false")
    admission = RenderAdmission(lambda: RenderCapacity(2., True, 4096 * MIB, 64 * MIB))
    with _client(tmp_path, renderer_options=replace(options(mode), admission=admission)) as client:
        monkeypatch.setenv("VISUALCSOUND_FORCE_MOCK_ENGINE", "false")
        session = create_session(client, start=False)
        response = client.post(f"/api/sessions/{session}/start")
        runtime = client.app.state.container.session_service._sessions[session]
        assert not runtime.worker._coordinator.process_ids
        assert runtime.worker._coordinator.shared_memory_name is None
        assert "<CsoundSynthesizer>" in runtime.compile_artifact.csd
        if mode == "auto":
            assert response.status_code == 200, response.text
            info = client.get(f"/api/sessions/{session}").json()["renderer"]
            assert info["selected"] == "single" and info["fallback_reason"] == "insufficient_cpu_capacity"
            assert info["effective_cpus"] == 2 and info["capacity_known"]
            assert info["capacity_error"] is None
            assert [lease.workers for lease in admission.leases] == [1]
        else:
            assert response.status_code == 500 and "insufficient_cpu_capacity" in response.text
            assert not admission.leases
        assert client.delete(f"/api/sessions/{session}").status_code == 204
        assert not admission.leases


def test_parallel_capacity_error_reaches_engine_stats(tmp_path, monkeypatch):
    from backend.app.engine.render_capacity import detect_render_capacity
    from backend.tests.session_parallel_support import options, create_session

    def read(path):
        if path == "/proc/meminfo":
            return "MemAvailable: 8388608 kB"
        if path == "/proc/self/cgroup":
            return "0::/session"
        if path == "/proc/self/mountinfo":
            return "1 0 0:1 / /sys/fs/cgroup rw - cgroup2 cgroup rw"
        raise FileNotFoundError(2, "No such file or directory", path)

    policy = options()
    policy.admission.probe = lambda: detect_render_capacity(
        read=read, platform="linux", affinity=set(range(12)), shared_available=2**26, descriptors_available=512)
    with _client(tmp_path, renderer_options=policy) as client:
        monkeypatch.setenv("VISUALCSOUND_FORCE_MOCK_ENGINE", "false")
        session = create_session(client)
        for suffix in ("", "/engine-stats"):
            info = client.get(f"/api/sessions/{session}{suffix}").json()["renderer"]
            assert info["selected"] == "single" and info["fallback_reason"] == "capacity_unknown"
            assert info["capacity_known"] is False
            assert info["capacity_error"] == "FileNotFoundError: [Errno 2] No such file or directory: '/sys/fs/cgroup/session/cpu.max'"


def test_parallel_session_admission_counts_suffix_other_sessions_and_releases_on_stop(tmp_path, monkeypatch):
    from dataclasses import replace
    from backend.app.engine.render_capacity import MIB, RenderAdmission, RenderCapacity
    from backend.tests.session_parallel_support import options, create_session

    monkeypatch.setenv("VISUALCSOUND_FORCE_MOCK_ENGINE", "false")
    admission = RenderAdmission(lambda: RenderCapacity(4., True, 4096 * MIB, 64 * MIB))
    with _client(tmp_path, renderer_options=replace(options(), admission=admission)) as client:
        monkeypatch.setenv("VISUALCSOUND_FORCE_MOCK_ENGINE", "false")
        first = create_session(client, case="four")
        assert client.get(f"/api/sessions/{first}").json()["renderer"]["worker_count"] == 3
        second = create_session(client)
        info = client.get(f"/api/sessions/{second}").json()["renderer"]
        assert info["selected"] == "single" and info["fallback_reason"] == "insufficient_cpu_capacity"
        assert sorted(lease.workers for lease in admission.leases) == [1, 3]
        assert client.post(f"/api/sessions/{first}/stop").status_code == 200
        assert client.post(f"/api/sessions/{second}/stop").status_code == 200
        assert not admission.leases
        assert client.post(f"/api/sessions/{second}/start").status_code == 200
        assert client.get(f"/api/sessions/{second}").json()["renderer"]["selected"] == "parallel"
    assert not admission.leases


@pytest.mark.parametrize("ksmps", [1, 32])
@pytest.mark.parametrize("sample_rate", [48000, 44100])
def test_parallel_session_live_edits_auditions_mixer_and_native_pcm(tmp_path, monkeypatch, ksmps, sample_rate):
    import numpy as np
    from backend.tests.session_parallel_support import options, create_session

    with _client(tmp_path, renderer_options=options()) as client:
        monkeypatch.setenv("VISUALCSOUND_FORCE_MOCK_ENGINE", "false")
        identity = create_session(client, ksmps=ksmps)
        base = f"/api/sessions/{identity}"
        runtime = client.app.state.container.session_service._sessions[identity]
        assert client.get(base).json()["renderer"]["selected"] == "parallel"
        assert runtime.midi_router.lane_output is runtime.worker.lane_output
        pids = runtime.worker._coordinator.process_ids
        track_id = "lead" + ("x" * 252 if ksmps == 32 else "")
        config = {"timing": {"tempo_bpm": 240, "steps_per_beat": 4}, "tracks": [
            {"track_id": track_id, "midi_channel": 1, "enabled": False,
             "pads": [{"pad_index": 0, "steps": [60, 64, None, 67]}, {"pad_index": 1, "steps": [72]}]}]}
        assert client.put(base + "/sequencer/config", json=config).status_code == 200
        with client.websocket_connect(f"/ws/sessions/{identity}/browser-clock") as socket:
            socket.send_json({"type": "claim_controller", "audio_context_sample_rate": sample_rate,
                "queue_low_water_frames": 1024, "queue_high_water_frames": 2048, "max_blocks_per_request": 512})
            assert socket.receive_json()["type"] == "stream_config"
            socket.send_json({"type": "audition", "request_id": "audition", "action": "start",
                "track_ids": [track_id], "sequence": [0]})
            assert socket.receive_json()["sequencer_status"]["auditions"][track_id]["active"]
            pcm = []
            for index in range(4):
                socket.send_json({"type": "request_render", "block_count": 512 // ksmps})
                metadata = socket.receive_json()
                assert metadata["type"] == "render_chunk", metadata
                assert (metadata["engine_sample_start"], metadata["engine_sample_end"]) == (index * 512, (index + 1) * 512)
                chunk = socket.receive_bytes()
                target_start = index * 512 * sample_rate // 48000
                target_end = (index + 1) * 512 * sample_rate // 48000
                assert metadata["target_frame_count"] == target_end - target_start
                assert len(chunk) == metadata["target_frame_count"] * 2 * 4
                pcm.append(chunk)
                if index == 0:
                    config["tracks"][0]["pads"][0]["steps"] = [65, 69, None, 72]
                    # Preparation completes with the browser paused: idle boundary ownership.
                    assert client.put(base + "/sequencer/config", json=config).status_code == 200
                if index == 1:
                    response = client.put(base + "/mixer", json={"strips": {"source0": {"gainDb": -6}}})
                    assert response.status_code == 200, response.text
                if index == 2:
                    # Reverse 512 frames into the 960-frame fade.
                    response = client.put(base + "/mixer", json={"strips": {"source0": {"gainDb": 0}}})
                    assert response.status_code == 200, response.text
                    service = client.app.state.container.session_service
                    previous = runtime.sequencer_request
                    async def fail_prepare(*args, **kwargs):
                        raise RuntimeError("injected live edit failure")
                    with monkeypatch.context() as scoped:
                        scoped.setattr(service._preparation, "prepare", fail_prepare)
                        config["timing"]["tempo_bpm"] = 241
                        assert client.put(base + "/sequencer/config", json=config).status_code == 500
                    assert runtime.sequencer_request is previous and runtime.worker.is_running
            assert np.max(np.abs(np.frombuffer(b"".join(pcm), dtype="<f4"))) > .0001
            assert runtime.worker._coordinator.process_ids == pids
            socket.send_json({"type": "audition", "request_id": "stop", "action": "stop", "track_ids": [track_id]})
            assert not socket.receive_json()["sequencer_status"]["auditions"]
            socket.send_json({"type": "release_controller"})
        assert client.post(base + "/panic").status_code == 200
        assert client.post(base + "/stop").status_code == 200
        assert not runtime.worker._coordinator.process_ids
        assert client.post(base + "/start").status_code == 200
        assert runtime.worker.render_sample_cursor == 0
        assert client.delete(base).status_code == 204
        assert runtime.worker._coordinator.shared_memory_name is None


@pytest.mark.parametrize("mode", ["single", "parallel"])
def test_live_fader_reversal_preserves_public_pcm_and_meter_timestamps(tmp_path, monkeypatch, mode):
    import numpy as np
    from backend.app.services import compiler_mixer
    from backend.tests.session_parallel_support import create_session, options

    frozen = (Path(__file__).parent / "fixtures/csound/mixer_ramp_reference.orc").read_text().rstrip("\n")
    traces = {}
    for arm in ("reference", "production", "stationary"):
        frames, meters = [], []
        with monkeypatch.context() as scope, _client(tmp_path / arm, renderer_options=options(mode)) as client:
            scope.setenv("VISUALCSOUND_FORCE_MOCK_ENGINE", "false")
            scope.delenv("VISUALCSOUND_PARALLEL_WORKER", raising=False)
            if arm == "reference":
                scope.setattr(compiler_mixer, "SETTLED_RAMP_OPCODE", frozen)
            identity = create_session(client, ksmps=32)
            base = f"/api/sessions/{identity}"
            runtime = client.app.state.container.session_service._sessions[identity]
            assert (frozen in runtime.compile_artifact.orc) == (arm == "reference")
            if mode == "parallel":
                assert client.get(base).json()["renderer"]["selected"] == mode
            with client.websocket_connect(f"/ws/sessions/{identity}/browser-clock") as socket:
                socket.send_json({"type": "claim_controller", "audio_context_sample_rate": 48000,
                    "queue_low_water_frames": 1024, "queue_high_water_frames": 2048, "max_blocks_per_request": 16})
                assert socket.receive_json()["type"] == "stream_config"
                socket.send_json({"type": "manual_midi", "midi": {
                    "type": "note_on", "channel": 1, "note": 60, "velocity": 100}})
                for i in range(16):
                    if arm != "stationary" and i in (5, 6):
                        response = client.put(base + "/mixer", json={"strips": {"source0": {"gainDb": -12 if i == 5 else 0}}})
                        assert response.status_code == 200, response.text
                    socket.send_json({"type": "request_render", "block_count": 16})
                    meta = socket.receive_json()
                    assert meta["type"] == "render_chunk", meta
                    assert (meta["engine_sample_start"], meta["engine_sample_end"], meta["target_frame_count"]) == (
                        i * 512, (i + 1) * 512, 512)
                    chunk = socket.receive_bytes()
                    assert len(chunk) == 512 * 2 * 4
                    frames.append(chunk)
                    meters.extend(meta["mixer_meters"])
                socket.send_json({"type": "release_controller"})
            assert client.delete(base).status_code == 204
        assert np.max(np.abs(np.frombuffer(b"".join(frames), dtype="<f4"))) > .0001
        assert len(meters) >= 3 and meters[0]["levels"]["source0"]
        traces[arm] = frames, meters
    assert traces["reference"] == traces["production"]
    moving, stationary = traces["production"][0], traces["stationary"][0]
    assert moving[:5] == stationary[:5]
    assert moving[5:7] != stationary[5:7]


def test_browser_clock_server_disables_websocket_deflate(monkeypatch):
    from backend.app import main

    options = {}
    monkeypatch.setattr("sys.argv", ["orchestron", "--no-reload"])
    monkeypatch.setattr(main, "create_app", lambda: main.app)
    monkeypatch.setattr(main.uvicorn, "run", lambda app, **kwargs: options.update(kwargs))
    main.run()
    assert options["ws_per_message_deflate"] is False


def test_parallel_manual_input_after_idle_refills_and_restart(tmp_path, monkeypatch):
    import numpy as np
    from backend.tests.session_parallel_support import options, create_session

    with _client(tmp_path, renderer_options=options()) as client:
        monkeypatch.setenv("VISUALCSOUND_FORCE_MOCK_ENGINE", "false")
        identity = create_session(client, ksmps=32)
        base = f"/api/sessions/{identity}"
        for restart in (False, True):
            if restart:
                assert client.post(base + "/stop").status_code == 200
                assert client.post(base + "/start").status_code == 200
            with client.websocket_connect(f"/ws/sessions/{identity}/browser-clock") as socket:
                socket.send_json({"type": "claim_controller", "audio_context_sample_rate": 48000,
                    "queue_low_water_frames": 1024, "queue_high_water_frames": 2048, "max_blocks_per_request": 96})
                assert socket.receive_json()["type"] == "stream_config"
                for index in range(4):
                    if index == 2:
                        socket.send_json({"type": "manual_midi", "midi": {
                            "type": "note_on", "channel": 1, "note": 60, "velocity": 100}})
                    request_id = f"refill-{index}"
                    socket.send_json({"type": "request_render", "block_count": 96, "request_id": request_id})
                    metadata = socket.receive_json()
                    pcm = np.frombuffer(socket.receive_bytes(), dtype="<f4")
                    assert metadata["type"] == "render_chunk"
                    telemetry = metadata["telemetry"]
                    assert telemetry["request_id"] == request_id
                    assert (telemetry["server_received_monotonic_ns"] <= telemetry["server_render_started_monotonic_ns"]
                            <= telemetry["server_render_completed_monotonic_ns"])
                    assert (metadata["engine_sample_start"], metadata["engine_sample_end"]) == (index * 3072, (index + 1) * 3072)
                    assert metadata["target_frame_count"] == 3072 and len(pcm) == 6144
                    assert np.isfinite(pcm).all()
                    assert (float(np.max(np.abs(pcm))) > .00001) == (index >= 2)
                socket.send_json({"type": "release_controller"})
        assert client.delete(base).status_code == 204


def test_parallel_session_failure_revokes_stream_and_next_start_uses_single(tmp_path, monkeypatch):
    from functools import partial
    from backend.tests.partition_process_support import controlled_process
    from backend.tests.session_parallel_support import options, create_session

    with _client(tmp_path, renderer_options=options()) as client:
        monkeypatch.setenv("VISUALCSOUND_FORCE_MOCK_ENGINE", "false")
        identity = create_session(client, start=False)
        base = f"/api/sessions/{identity}"
        service = client.app.state.container.session_service
        runtime = service._sessions[identity]
        runtime.worker._coordinator._target = partial(controlled_process, mode="second_block_error")
        assert client.post(base + "/start").status_code == 200
        with client.websocket_connect(f"/ws/sessions/{identity}/browser-clock") as socket:
            socket.send_json({"type": "claim_controller", "audio_context_sample_rate": 48000,
                "queue_low_water_frames": 1024, "queue_high_water_frames": 2048, "max_blocks_per_request": 8})
            assert socket.receive_json()["type"] == "stream_config"
            socket.send_json({"type": "request_render", "block_count": 8})
            message = socket.receive_json()
            assert message["type"] == "engine_error", message  # No partial metadata/PCM.
            assert socket.receive()["type"] == "websocket.close"
        # Synchronize with failure cleanup, which owns the lifecycle lock.
        async def settled():
            async with runtime.lifecycle_lock:
                return service._session_info(runtime)
        info = client.portal.call(settled)
        assert info.state.value == "error" and info.renderer.failed
        # Failure on the second synthesis step invalidates the entire first
        # coordination batch; neither a partial batch nor PCM may be committed.
        assert (info.renderer.committed_sample, info.renderer.published_sample) == (0, 0)
        assert not runtime.worker._coordinator.process_ids
        assert runtime.worker._coordinator.shared_memory_name is None
        assert not service._connections.has_browser_controller(identity)
        assert client.post(base + "/start").status_code == 200
        info = client.get(base).json()
        assert info["renderer"]["selected"] == "single"
        assert info["renderer"]["fallback_reason"] == "previous_parallel_failure"
        assert info["renderer"]["committed_sample"] == 0 and not info["renderer"]["failed"]
        assert runtime.worker._csound is not None


def test_parallel_session_lease_replacement_withholds_old_completed_audio(tmp_path, monkeypatch):
    from functools import partial
    import multiprocessing
    from fastapi import HTTPException
    from backend.tests.partition_process_support import controlled_process
    from backend.tests.session_parallel_support import options, create_session
    from backend.tests.test_session_lifecycle import claim, noop
    from backend.app.models.session import BrowserClockRequestRenderRequest
    with _client(tmp_path, renderer_options=options()) as client:
        monkeypatch.setenv("VISUALCSOUND_FORCE_MOCK_ENGINE", "false")
        identity = create_session(client, start=False)
        service = client.app.state.container.session_service
        runtime = service._sessions[identity]
        context = multiprocessing.get_context("spawn")
        entered, release = context.Event(), context.Event()
        runtime.worker._coordinator._target = partial(controlled_process, mode="hold_once", entered=entered, release=release)
        assert client.post(f"/api/sessions/{identity}/start").status_code == 200
        async def scenario():
            await service.claim_browser_clock_controller(identity, "old", claim(), send_json=noop, close=noop)
            request = BrowserClockRequestRenderRequest(type="request_render", block_count=2)
            rendering = asyncio.create_task(service.render_browser_clock_audio(identity, "old", request))
            try:
                assert await asyncio.to_thread(entered.wait, 5)
                await service.claim_browser_clock_controller(identity, "new", claim(), send_json=noop, close=noop)
                release.set()
                with pytest.raises(HTTPException) as error:
                    await rendering
                assert error.value.status_code == 409
                metadata, pcm = await service.render_browser_clock_audio(identity, "new", request)
                assert metadata["engine_sample_start"] == 64 and len(pcm) == 64 * 8
            finally:
                release.set()
        client.portal.call(scenario)


@pytest.mark.parametrize("action", ["stop", "delete"])
def test_parallel_session_stop_or_delete_cancels_inflight_start(tmp_path, monkeypatch, action):
    from concurrent.futures import ThreadPoolExecutor
    from functools import partial
    import multiprocessing
    from backend.tests.partition_process_support import controlled_process
    from backend.tests.session_parallel_support import options, create_session

    with _client(tmp_path, renderer_options=options()) as client:
        monkeypatch.setenv("VISUALCSOUND_FORCE_MOCK_ENGINE", "false")
        identity = create_session(client, start=False)
        base = f"/api/sessions/{identity}"
        runtime = client.app.state.container.session_service._sessions[identity]
        context = multiprocessing.get_context("spawn")
        entered, release = context.Event(), context.Event()
        runtime.worker._coordinator._target = partial(controlled_process, mode="hang_compile", entered=entered, release=release)
        try:
            with ThreadPoolExecutor() as pool:
                starting = pool.submit(client.post, base + "/start")
                assert entered.wait(5)
                cancelled = client.post(base + "/stop") if action == "stop" else client.delete(base)
                assert cancelled.status_code == (200 if action == "stop" else 204), cancelled.text
                assert starting.result(5).status_code == 409
            assert not runtime.worker.is_running and runtime.worker._csound is None
            assert not runtime.worker._coordinator.process_ids
            assert runtime.worker._coordinator.shared_memory_name is None
        finally:
            runtime.worker.stop()


@pytest.mark.parametrize("mode", ["auto", "parallel"])
def test_parallel_session_internal_preparation_failure_preserves_canonical_fallback(tmp_path, monkeypatch, mode):
    from backend.tests.session_parallel_support import options, create_session
    with _client(tmp_path, renderer_options=options(mode)) as client:
        monkeypatch.setenv("VISUALCSOUND_FORCE_MOCK_ENGINE", "false")
        identity = create_session(client, start=False)
        def fail_partition(*args, **kwargs):
            raise ValueError("injected partition preparation failure")
        monkeypatch.setattr(client.app.state.container.compiler_service, "compile_realtime_partitions", fail_partition)
        response = client.post(f"/api/sessions/{identity}/start")
        assert response.status_code == (200 if mode == "auto" else 422), response.text
        runtime = client.app.state.container.session_service._sessions[identity]
        assert not runtime.worker._coordinator.process_ids
        assert "parallel_prepare_failed" in runtime.worker.renderer_diagnostics["fallback_reason"]
        assert runtime.worker.is_running == (mode == "auto")


@pytest.mark.parametrize("mode", ["auto", "parallel"])
def test_parallel_session_ineligible_graph_and_invalid_canonical_compile(tmp_path, monkeypatch, mode):
    from backend.tests.session_parallel_support import options, create_session
    with _client(tmp_path, renderer_options=options(mode)) as client:
        monkeypatch.setenv("VISUALCSOUND_FORCE_MOCK_ENGINE", "false")
        identity = create_session(client, case="unsupported", start=False)
        response = client.post(f"/api/sessions/{identity}/start")
        assert response.status_code == (200 if mode == "auto" else 500), response.text
        runtime = client.app.state.container.session_service._sessions[identity]
        assert not runtime.worker._coordinator.process_ids
        assert runtime.worker.renderer_diagnostics["fallback_reason"]
        assert client.post(f"/api/sessions/{identity}/stop").status_code == 200
        from backend.app.services.compiler_common import CompilationError
        def invalid(*args, **kwargs):
            raise CompilationError(["invalid canonical fixture"])
        monkeypatch.setattr(client.app.state.container.compiler_service, "compile_patch_bundle", invalid)
        response = client.post(f"/api/sessions/{identity}/compile")
        assert response.status_code == 422
        assert not runtime.worker.is_running


@pytest.mark.parametrize("requested_mode", ["auto", "parallel"])
def test_partition_planning_is_not_activated_by_session_lifecycle(tmp_path, monkeypatch, requested_mode):
    from backend.app.engine.csound_worker import CsoundWorker

    def unexpected(*_args, **_kwargs):
        pytest.fail("Session lifecycle must not invoke the diagnostic partition planner")

    monkeypatch.setattr("backend.app.services.compiler_service.CompilerService.analyze_realtime_graph", unexpected)
    monkeypatch.setattr("backend.app.services.compiler_service.CompilerService.compile_realtime_partitions", unexpected)
    monkeypatch.setattr("backend.app.services.render_partition_plan.plan_render_partitions", unexpected)
    monkeypatch.setattr("backend.app.engine.parallel_csound_renderer.PartitionRenderCoordinator.start", unexpected)
    # This is still NOT a supported runtime setting; no opt-in can activate T05.
    monkeypatch.setenv("VISUALCSOUND_REALTIME_RENDERER", requested_mode)
    with _client(tmp_path) as client:
        session = _create_running_session(client, patch_name="Planner remains diagnostic")
        runtime = client.app.state.container.session_service._sessions[session]
        assert type(runtime.worker) is CsoundWorker
        assert not any("partition" in key.lower() for key in runtime.compile_artifact.manifest)
        assert client.post(f"/api/sessions/{session}/stop").status_code == 200
        assert client.post(f"/api/sessions/{session}/start").status_code == 200
        assert type(runtime.worker) is CsoundWorker


@pytest.mark.parametrize("native", [False, True])
def test_session_renderer_contract_covers_lifecycle_and_pcm_api(tmp_path, monkeypatch, native):
    from typing import get_protocol_members

    from backend.app.engine.realtime_renderer import RealtimeRenderer
    from backend.app.engine.renderer_factory import create_realtime_renderer
    from backend.app.services import session_service

    members = get_protocol_members(RealtimeRenderer)
    workers, options = [], []

    class ContractOnlyRenderer:
        # Deliberately neither a CsoundWorker subclass nor an unrestricted proxy:
        # fail if services depend on native/private details outside the interface.
        def __init__(self, worker):
            self._wrapped = worker

        def __getattr__(self, name):
            if name not in members:
                raise AssertionError(f"Session accessed undeclared renderer member: {name}")
            return getattr(self._wrapped, name)

    def factory(**kwargs):
        options.append(kwargs)
        worker = create_realtime_renderer(**kwargs)
        workers.append(worker)
        return ContractOnlyRenderer(worker)

    monkeypatch.setattr(session_service, "create_realtime_renderer", factory)
    with _client(tmp_path) as client:
        monkeypatch.setenv("VISUALCSOUND_FORCE_MOCK_ENGINE", str(not native))
        session = _create_running_session(client, patch_name="Renderer interface")
        base = f"/api/sessions/{session}"
        runtime = client.app.state.container.session_service._sessions[session]
        assert type(runtime.worker) is ContractOnlyRenderer
        assert workers[0].backend == ("ctcsound" if native else "mock")
        assert options == [{"gen_audio_assets_dir": str(tmp_path / "gen_audio_assets"),
                            "csound_performance_logging": False}]
        assert runtime.midi_router.lane_output is workers[0].lane_output
        config = {"tracks": [{"track_id": "lead", "length_beats": 1,
                              "pads": [{"pad_index": 0, "length_beats": 1, "steps": [60]}]}]}
        assert client.post(base + "/sequencer/start", json={"config": config}).status_code == 200
        with client.websocket_connect(f"/ws/sessions/{session}/browser-clock") as socket:
            socket.send_json({"type": "claim_controller", "audio_context_sample_rate": 48000,
                              "queue_low_water_frames": 1024, "queue_high_water_frames": 2048,
                              "max_blocks_per_request": 8})
            assert socket.receive_json()["type"] == "stream_config"
            for start in (0, 512):
                socket.send_json({"type": "request_render", "block_count": 8})
                metadata = socket.receive_json()
                assert metadata["type"] == "render_chunk", metadata
                assert (metadata["engine_sample_start"], metadata["engine_sample_end"]) == (start, start + 512)
                assert metadata["target_frame_count"] == 512 and metadata["channels"] == 2
                assert len(socket.receive_bytes()) == 512 * 2 * 4
            socket.send_json({"type": "release_controller"})
        assert client.post(base + "/panic").status_code == 200
        assert client.post(base + "/stop").status_code == 200
        assert client.post(base + "/start").status_code == 200
        assert len(workers) == 1 and runtime.worker.render_sample_cursor == 0
        assert client.delete(base).status_code == 204
        assert not workers[0].is_running


@pytest.mark.parametrize("logging_enabled", [False, True])
def test_session_uses_configured_csound_performance_logging(tmp_path, monkeypatch, logging_enabled):
    monkeypatch.setenv("VISUALCSOUND_CSOUND_PERFORMANCE_LOGGING", str(logging_enabled).lower())
    with _client(tmp_path) as client:
        session = _create_running_session(client, patch_name="Logging policy")
        worker = client.app.state.container.session_service._sessions[session].worker
        assert worker._csound_performance_logging is logging_enabled


def test_sequencer_accepts_exact_loop_bounds_within_the_requested_steps(tmp_path: Path) -> None:
    config = json.loads((Path(__file__).parent / "fixtures/sequencers/arranger_seek.json").read_text())
    config.update(playback_start_step=3, playback_end_step=4, playback_loop=True, playback_loop_subunits=[9911, 9912])
    with _client(tmp_path) as client:
        patch = client.post("/api/patches", json=_minimal_patch_payload()).json()
        session = client.post("/api/sessions", json={"patch_id": patch["id"]}).json()
        path = f"/api/sessions/{session['session_id']}/sequencer"
        response = client.post(path + "/seek", json={"config": config, "position_step": 3})
        assert response.status_code == 200, response.text
        assert response.json()["transport_subunit"] == 9911
        for invalid in ([9912, 9911], [0, 9912], [9911, 10081]):
            assert client.put(path + "/config", json={**config, "playback_loop_subunits": invalid}).status_code == 422


def test_sequencer_configuration_snapshot_and_conditional_prepare(tmp_path: Path, monkeypatch) -> None:
    fixture = json.loads((Path(__file__).parent / "fixtures/performance_creator/all_sources.json").read_text())
    with _client(tmp_path) as client:
        patch = client.post("/api/patches", json=_minimal_patch_payload()).json()
        session = client.post("/api/sessions", json={"patch_id": patch["id"]}).json()
        path = f"/api/sessions/{session['session_id']}/sequencer/config"
        snapshot = client.get(path).json()
        assert snapshot["config"] is None
        result = client.put(path, json={**fixture["wire"], "expected_generation": snapshot["generation"]})
        assert result.status_code == 200, result.text
        runtime = client.app.state.container.session_service._sessions[session["session_id"]]
        request_type = type(runtime.sequencer_request)
        original_dump = request_type.model_dump
        def dump_outside_configuration_lock(request, **kwargs):
            assert not runtime.configuration_lock.locked()
            return original_dump(request, **kwargs)
        monkeypatch.setattr(request_type, "model_dump", dump_outside_configuration_lock)
        current = client.get(path).json()
        assert current["generation"] > snapshot["generation"]
        rejected = client.put(path, json={**fixture["wire"], "expected_generation": snapshot["generation"]})
        assert rejected.status_code == 409, rejected.text
        assert client.get(path).json() == current
        assert "expected_generation" not in current["config"]


def test_performance_validation_request_is_bounded_before_parsing(tmp_path: Path) -> None:
    with _client(tmp_path, performance_config_max_bytes=128) as client:
        response = client.post("/api/performances/validate", content=b"x" * (129 + PERSISTED_JSON_REQUEST_OVERHEAD_BYTES),
                               headers={"Content-Type": "application/json"})
        assert response.status_code == 413


def test_performance_validation_is_read_only_and_rejects_clip_overlap(tmp_path: Path) -> None:
    import copy
    config = json.loads((Path(__file__).parent / "fixtures/clip_transposition/performance.json").read_text())
    config["instruments"] = []
    with _client(tmp_path) as client:
        capabilities = client.get("/api/performances/capabilities")
        assert capabilities.status_code == 200
        assert capabilities.json()["conditionalWrites"] == "expected_updated_at"
        before = client.get("/api/performances").json(), client.get("/api/sessions").json()
        result = client.post("/api/performances/validate", json={"config": config})
        assert result.status_code == 200, result.text
        assert result.json()["validation"] == {"authored": "passed", "routing": "passed", "preparation": "not_run"}
        invalid = copy.deepcopy(config)
        lane = invalid["sequencer"]["clipArrangement"]["lanes"][0]
        clip = copy.deepcopy(lane["clips"][0])
        clip["id"] = "collision"
        for index, child in enumerate(clip["children"]):
            child["id"] = f"collision-ref-{index}"
        lane["clips"].append(clip)
        rejected = client.post("/api/performances/validate", json={"config": invalid})
        assert rejected.status_code == 422, rejected.text
        assert "overlap" in rejected.text.lower()
        assert (client.get("/api/performances").json(), client.get("/api/sessions").json()) == before


def test_performance_conditional_update_rejects_stale_writer(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        saved = client.post("/api/performances", json={"name": "Draft", "config": {"version": 22}}).json()
        path = "/api/performances/" + saved["id"]
        first = client.put(path, json={"name": "First", "expected_updated_at": saved["updated_at"]})
        assert first.status_code == 200, first.text
        stale = client.put(path, json={"name": "Stale", "expected_updated_at": saved["updated_at"]})
        assert stale.status_code == 409, stale.text
        assert client.get(path).json()["name"] == "First"
        fresh = client.put(path, json={"name": "Second", "expected_updated_at": first.json()["updated_at"]})
        assert fresh.status_code == 200, fresh.text


def test_analog_drumkit_cymbal_update_persists_and_compiles(tmp_path: Path) -> None:
    from backend.tests.csound_test_support import load_patch_fixture

    previous = load_patch_fixture("analog_drumkit_breakbeat")
    revised = load_patch_fixture("analog_drumkit_cymbals")
    with _client(tmp_path) as client:
        created = client.post("/api/patches", json=previous.model_dump(mode="json"))
        assert created.status_code == 201, created.text
        patch_id = created.json()["id"]
        updated = client.put(f"/api/patches/{patch_id}", json={
            "graph": revised.graph.model_dump(mode="json", by_alias=True),
            "instrument_type": "percussion",
        })
        assert updated.status_code == 200, updated.text
        saved = client.get(f"/api/patches/{patch_id}").json()
        assert saved["id"] == patch_id and saved["name"] == previous.name
        assert saved["instrument_type"] == "percussion"
        assert saved["graph"] == revised.graph.model_dump(mode="json", by_alias=True)
        exported = client.post("/api/bundles/export/patch", json={**saved, "sourcePatchId": patch_id})
        assert exported.status_code == 200, exported.text
        restored = client.post("/api/bundles/import/expand?preview=true", content=exported.content,
                               headers={"X-File-Name": "Analog_Drumkit.orch.instrument.json"})
        assert restored.status_code == 200, restored.text
        assert restored.json()["graph"] == saved["graph"]
        values = {"crash_decay": 2.6, "ride_brightness": .5}
        session = client.post("/api/sessions", json={"instruments": [
            {"id": "kit", "patch_id": patch_id, "midi_channel": 10,
             "performance_controller_values": values},
        ]})
        assert session.status_code == 201, session.text
        compiled = client.post(f"/api/sessions/{session.json()['session_id']}/compile")
        assert compiled.status_code == 200, compiled.text
        controls = compiled.json()["manifest"]["performanceControllers"]["kit"]
        assert {key: controls[key]["value"] for key in values} == values
        assert len(controls) == 19


def test_hrtfmove2_opcode_exposes_position_and_audio_ports_only(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        catalog = client.get("/api/opcodes").json()
        node = next(item for item in catalog if item["name"] == "hrtfmove2")
        assert client.get("/api/opcodes/hrtfmove2").json() == node
        assert node["documentation_url"] == "https://csound.com/docs/manual/hrtfmove2.html"
        assert node["category"] == "mixer"
        assert [(p["id"], p["signal_type"], p["default"]) for p in node["inputs"]] == [
            ("asrc", "a", None), ("kaz", "k", 0), ("kelev", "k", 0),
        ]
        assert [(p["id"], p["signal_type"]) for p in node["outputs"]] == [("aleft", "a"), ("aright", "a")]


def test_opcodes_include_compress2_pareq_hsboscil_manual_signatures(tmp_path: Path) -> None:
    expected = {
        "compress2": ("dynamics", "ar", [
            ("aasig", "a", None), ("acsig", "a", None), ("kthresh", "k", -90),
            ("kloknee", "k", -52), ("khiknee", "k", -30), ("kratio", "k", 3),
            ("katt", "k", 0.01), ("krel", "k", 0.1), ("ilook", "i", 0.05),
        ]),
        "pareq": ("filter", "ares", [
            ("asig", "a", None), ("kc", "k", 1000), ("kv", "k", 1),
            ("kq", "k", 0.70710678), ("imode", "i", 0), ("iskip", "i", 0),
        ]),
        "hsboscil": ("oscillator", "ares", [
            ("kamp", "k", 0.2), ("ktone", "k", 0), ("kbrite", "k", 0),
            ("ibasfreq", "i", 220), ("iwfn", "i", 1), ("ioctfn", "i", None),
            ("ioctcnt", "i", 3), ("iphs", "i", 0),
        ]),
    }
    with _client(tmp_path) as client:
        response = client.get("/api/opcodes")
        assert response.status_code == 200
        by_name = {item["name"]: item for item in response.json()}
        for name, (category, output, inputs) in expected.items():
            opcode = by_name[name]
            assert client.get(f"/api/opcodes/{name}").json() == opcode
            assert opcode["category"] == category
            assert opcode["documentation_url"] == f"https://csound.com/docs/manual/{name}.html"
            assert opcode["documentation_url"] in opcode["documentation_markdown"]
            assert [(p["id"], p["signal_type"], p["default"]) for p in opcode["inputs"]] == inputs
            assert [(p["id"], p["signal_type"]) for p in opcode["outputs"]] == [(output, "a")]
            for port in opcode["inputs"]:
                assert port["required"] is (port["id"] not in {"imode", "iskip", "ioctcnt", "iphs"})
                assert port["accepted_signal_types"] == (["k", "i"] if port["signal_type"] == "k" else [])


def test_opcodes_include_zdf_and_zfilter_manual_signatures(tmp_path: Path) -> None:
    expected = {
        "zdf_1pole": (["ain", "xcf", "kmode", "istor"], ["aout"]),
        "zdf_1pole_mode": (["ain", "xcf", "istor"], ["alp", "ahp"]),
        "zdf_2pole": (["ain", "xcf", "xq", "kmode", "istor"], ["aout"]),
        "zdf_2pole_mode": (["ain", "xcf", "xq", "istor"], ["alp", "abp", "ahp"]),
        "zdf_ladder": (["ain", "xcf", "xq", "istor"], ["aout"]),
        "zfilter2": (["asig", "kdamp", "kfreq", "im", "in", "icoeffs"], ["aout"]),
    }
    with _client(tmp_path) as client:
        response = client.get("/api/opcodes?category=filter")
        assert response.status_code == 200
        by_name = {item["name"]: item for item in response.json()}
        for name, (inputs, outputs) in expected.items():
            opcode = by_name[name]
            assert client.get(f"/api/opcodes/{name}").json() == opcode
            assert opcode["category"] == "filter"
            assert opcode["documentation_url"] == f"https://csound.com/docs/manual/{name}.html"
            assert opcode["documentation_url"] in opcode["documentation_markdown"]
            assert [p["id"] for p in opcode["inputs"]] == inputs
            assert [(p["id"], p["signal_type"]) for p in opcode["outputs"]] == [(p, "a") for p in outputs]
            assert opcode["inputs"][0]["signal_type"] == "a"
            assert opcode["inputs"][0]["default"] is None
            for port in opcode["inputs"][1:]:
                assert port["signal_type"] == ("k" if port["id"].startswith(("k", "x")) else "i")
                assert port["required"] is (port["id"] not in {"kmode", "istor"})
                if port["id"] in {"xcf", "xq"}:
                    assert port["accepted_signal_types"] == ["a", "k", "i"]
                    assert port["default"] == (1200 if port["id"] == "xcf" else 1)
                elif port["id"] in {"kmode", "kdamp", "kfreq"}:
                    assert port["accepted_signal_types"] == ["k", "i"]
                    assert port["default"] == 0
                elif port["id"] == "istor":
                    assert port["default"] == 0
            if name == "zfilter2":
                assert [p["default"] for p in opcode["inputs"][3:5]] == [3, 2]
                assert len(opcode["inputs"][5]["default"].split(",")) == 5


def test_zfilter_opcode_compile_rejects_mismatched_coefficients(tmp_path: Path) -> None:
    payload = _minimal_patch_payload()
    payload["graph"]["nodes"].append({
        "id": "filter", "opcode": "zfilter2", "params": {"asig": 0, "icoeffs": "1, -0.5"},
    })
    payload["graph"]["nodes"].append({"id": "out", "opcode": "outs", "params": {"left": 0, "right": 0}})
    with _client(tmp_path) as client:
        patch = client.post("/api/patches", json=payload)
        assert patch.status_code == 201
        session = client.post("/api/sessions", json={"patch_id": patch.json()["id"]})
        assert session.status_code == 201
        response = client.post(f"/api/sessions/{session.json()['session_id']}/compile")
        assert response.status_code == 422
        assert "coefficient count (2)" in response.text


def test_opcodes_include_atone_filters_with_manual_signatures(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        response = client.get("/api/opcodes")
        assert response.status_code == 200
        by_name = {item["name"]: item for item in response.json()}

    for name in ("atone", "atonek", "atonex"):
        opcode = by_name[name]
        rate = "k" if name == "atonek" else "a"
        cutoff = "xhp" if name == "atonex" else "khp"
        expected_inputs = [(f"{rate}sig", rate, True), (cutoff, "k", True)]
        if name == "atonex":
            expected_inputs.append(("inumlayer", "i", False))
        expected_inputs.append(("iskip", "i", False))
        assert opcode["category"] == "filter"
        assert opcode["documentation_url"] == f"https://csound.com/docs/manual/{name}.html"
        assert opcode["documentation_url"] in opcode["documentation_markdown"]
        assert "highpass" in opcode["tags"]
        assert [(p["id"], p["signal_type"], p["required"]) for p in opcode["inputs"]] == expected_inputs
        assert [(p["id"], p["signal_type"]) for p in opcode["outputs"]] == [(f"{rate}out", rate)]
        inputs = {p["id"]: p for p in opcode["inputs"]}
        assert inputs[f"{rate}sig"]["default"] is None
        assert inputs[f"{rate}sig"]["accepted_signal_types"] == (["k", "i"] if rate == "k" else [])
        assert inputs[cutoff]["default"] == (10 if name == "atonek" else 200)
        assert inputs[cutoff]["accepted_signal_types"] == (["a", "k", "i"] if name == "atonex" else ["k", "i"])
        assert inputs["iskip"]["default"] == 0
        if name == "atonex":
            assert inputs["inumlayer"]["default"] == 4


def test_opcodes_include_all_stk_instruments_and_manual_controller_pairs(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        response = client.get("/api/opcodes")
        assert response.status_code == 200
        by_name = {item["name"]: item for item in response.json()}

    for name, controllers in STK_CONTROLLERS.items():
        opcode = by_name[name]
        assert opcode["documentation_url"] == f"https://csound.com/docs/manual/{name}.html"
        assert "stkopd" in opcode["documentation_markdown"]
        assert "stk" in opcode["tags"]
        assert opcode["icon"] == "/static/icons/vco.svg"
        assert [(p["id"], p["signal_type"]) for p in opcode["outputs"]] == [("asignal", "a")]
        inputs = opcode["inputs"]
        assert [(p["id"], p["signal_type"], p["required"]) for p in inputs[:2]] == [
            ("ifrequency", "i", True), ("iamplitude", "i", True),
        ]
        assert inputs[0]["default"] == (60 if name == "STKDrummer" else 440)
        assert inputs[1]["default"] == 0.2
        assert len(inputs) == 2 + 2 * len(controllers)
        for index, (controller_id, number) in enumerate(controllers, start=1):
            controller, value = inputs[2 * index:2 * index + 2]
            assert controller["id"] == controller_id
            assert controller["default"] == number
            assert value["id"] == f"kv{index}"
            assert value["default"] is None
            for port in (controller, value):
                assert port["signal_type"] == "k"
                assert port["accepted_signal_types"] == ["k", "i"]
                assert port["required"] is False


def test_app_state_acknowledgement_validates_off_event_loop_and_preserves_errors(tmp_path, monkeypatch):
    from backend.app.models.app_state import AppStateUpdateRequest
    original = AppStateUpdateRequest.model_validate_json
    calls = []

    def validate(cls, body, **kwargs):
        with pytest.raises(RuntimeError, match="no running event loop"):
            asyncio.get_running_loop()
        calls.append(True)
        return original(body, **kwargs)

    monkeypatch.setattr(AppStateUpdateRequest, "model_validate_json", classmethod(validate))
    with _client(tmp_path) as client:
        path = "/api/app-state?return_state=false"
        response = client.put(path, json={"state": {"version": 4, "performanceName": "Saved"}})
        assert response.status_code == 204 and response.content == b""
        assert client.get("/api/app-state").json()["state"]["performanceName"] == "Saved"
        for body in (b"not-json", b"\xff", b'{"state": []}', b'{}'):
            invalid = client.put(path, content=body, headers={"Content-Type": "application/json"})
            assert invalid.status_code == 422
            assert invalid.json()["detail"][0]["loc"][0] == "body"
        assert len(calls) == 5
        assert client.get("/api/app-state").json()["state"]["performanceName"] == "Saved"


def test_app_state_round_trip(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        missing = client.get("/api/app-state")
        assert missing.status_code == 404

        payload = {
            "state": {
                "version": 1,
                "activePage": "sequencer",
                "performanceName": "Last Set",
                "sequencer": {"bpm": 128, "tracks": []},
            }
        }
        saved = client.put("/api/app-state", json=payload)
        assert saved.status_code == 200
        saved_body = saved.json()
        assert saved_body["state"] == migrate_sequencer_timing(payload["state"], app_state=True)
        first_updated_at = saved_body["updated_at"]

        loaded = client.get("/api/app-state")
        assert loaded.status_code == 200
        assert loaded.json()["state"] == migrate_sequencer_timing(payload["state"], app_state=True)

        updated = client.put(
            "/api/app-state",
            json={"state": {"version": 1, "activePage": "config", "performanceName": "Last Set (Updated)"}},
        )
        assert updated.status_code == 200
        updated_body = updated.json()
        assert updated_body["state"]["activePage"] == "config"
        assert updated_body["updated_at"] >= first_updated_at


def test_app_state_rejects_oversized_persisted_document_without_overwriting(tmp_path: Path) -> None:
    with _client(tmp_path, app_state_max_bytes=64, persisted_json_string_max_bytes=1024) as client:
        initial = {"state": {"version": 1, "activePage": "instrument"}}
        assert client.put("/api/app-state", json=initial).status_code == 200

        response = client.put("/api/app-state", json={"state": {"version": 1, "blob": "x" * 80}})

        assert response.status_code == 422
        assert "state exceeds maximum persisted JSON size" in response.text
        loaded = client.get("/api/app-state")
        assert loaded.status_code == 200
        assert loaded.json()["state"] == initial["state"]


def test_app_state_rejects_oversized_nested_string(tmp_path: Path) -> None:
    with _client(tmp_path, app_state_max_bytes=1024, persisted_json_string_max_bytes=8) as client:
        response = client.put("/api/app-state", json={"state": {"nested": {"blob": "x" * 9}}})

        assert response.status_code == 422
        assert "state.nested.blob exceeds maximum persisted JSON string size" in response.text


def test_app_state_rejects_oversized_request_before_json_parsing(tmp_path: Path) -> None:
    body_limit = 64 + PERSISTED_JSON_REQUEST_OVERHEAD_BYTES
    with _client(tmp_path, app_state_max_bytes=64, persisted_json_string_max_bytes=body_limit * 2) as client:
        response = client.put("/api/app-state", json={"state": {"blob": "x" * body_limit}})

        assert response.status_code == 413
        assert "Persistent JSON request exceeds maximum size" in response.text


def test_patch_ui_layout_supports_nested_sequencer_payload(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        patch_payload = {
            "name": "Sequencer Layout Patch",
            "description": "ui layout nesting",
            "schema_version": 1,
            "graph": {
                "nodes": [],
                "connections": [],
                "ui_layout": {
                    "sequencer": {
                        "bpm": 120,
                        "midiChannel": 1,
                        "stepCount": 32,
                        "steps": [60, None, 67, None] + [None] * 28,
                    }
                },
                "engine_config": {"sr": 48000, "ksmps": 64, "nchnls": 2, "0dbfs": 1.0},
            },
        }

        created = client.post("/api/patches", json=patch_payload)
        assert created.status_code == 201
        patch_id = created.json()["id"]

        loaded = client.get(f"/api/patches/{patch_id}")
        assert loaded.status_code == 200
        sequencer = loaded.json()["graph"]["ui_layout"]["sequencer"]
        assert sequencer["bpm"] == 120
        assert sequencer["midiChannel"] == 1
        assert sequencer["stepCount"] == 32
        assert len(sequencer["steps"]) == 32
        assert sequencer["steps"][0] == 60
        assert sequencer["steps"][1] is None


def test_patch_description_length_limit_is_2048_characters(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        allowed_description = "a" * 2048
        created = client.post(
            "/api/patches",
            json=_minimal_patch_payload(name="Description Limit Patch", description=allowed_description),
        )

        assert created.status_code == 201
        patch_id = created.json()["id"]
        assert created.json()["description"] == allowed_description
        assert client.get("/api/patches").json()[0]["description"] == allowed_description

        rejected_create = client.post(
            "/api/patches",
            json=_minimal_patch_payload(name="Oversized Description Patch", description="b" * 2049),
        )
        assert rejected_create.status_code == 422
        assert "2048" in rejected_create.text

        rejected_update = client.put(f"/api/patches/{patch_id}", json={"description": "c" * 2049})
        assert rejected_update.status_code == 422
        assert "2048" in rejected_update.text

        loaded = client.get(f"/api/patches/{patch_id}")
        assert loaded.status_code == 200
        assert loaded.json()["description"] == allowed_description


def test_patch_template_flag_defaults_and_updates(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        regular = client.post("/api/patches", json=_minimal_patch_payload(name="Regular Patch"))
        assert regular.status_code == 201
        assert regular.json()["is_template"] is False
        assert client.get("/api/patches").json()[0]["is_template"] is False

        template_payload = _minimal_patch_payload(name="Template Patch")
        template_payload["is_template"] = True
        template = client.post("/api/patches", json=template_payload)
        assert template.status_code == 201
        patch_id = template.json()["id"]
        assert template.json()["is_template"] is True

        listed = client.get("/api/patches").json()
        assert listed[0]["id"] == patch_id
        assert listed[0]["is_template"] is True

        updated = client.put(f"/api/patches/{patch_id}", json={"is_template": False})
        assert updated.status_code == 200
        assert updated.json()["is_template"] is False
        loaded = client.get(f"/api/patches/{patch_id}")
        assert loaded.status_code == 200
        assert loaded.json()["is_template"] is False


def test_patch_always_on_flag_and_audio_port_summaries(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        regular = client.post("/api/patches", json=_minimal_patch_payload(name="Regular Patch"))
        assert regular.status_code == 201
        assert regular.json()["always_on"] is False

        rejected_create_payload = _minimal_patch_payload(name="Invalid Always-On Patch")
        rejected_create_payload["always_on"] = True
        rejected_create = client.post("/api/patches", json=rejected_create_payload)
        assert rejected_create.status_code == 201
        assert rejected_create.json()["always_on"] is True

        rejected_update = client.put(f"/api/patches/{regular.json()['id']}", json={"always_on": True})
        assert rejected_update.status_code == 200
        assert rejected_update.json()["always_on"] is True

        effect = client.post("/api/patches", json=_always_on_effect_patch_payload(name="Stereo Effect"))
        assert effect.status_code == 201
        patch_id = effect.json()["id"]
        assert effect.json()["always_on"] is True

        listed = client.get("/api/patches").json()
        listed_effect = next(patch for patch in listed if patch["id"] == patch_id)
        assert listed_effect["always_on"] is True
        assert listed_effect["audio_inlet_names"] == ["left", "right"]
        assert listed_effect["audio_outlet_names"] == []

        source = client.post("/api/patches", json=_audio_source_patch_payload(name="Stereo Source"))
        assert source.status_code == 201
        listed = client.get("/api/patches").json()
        listed_source = next(patch for patch in listed if patch["id"] == source.json()["id"])
        assert listed_source["always_on"] is False
        assert listed_source["audio_inlet_names"] == []
        assert listed_source["audio_outlet_names"] == ["left", "right"]

        connected_effect = client.post(
            "/api/patches",
            json=_always_on_effect_patch_payload(name="Connected Stereo Effect", connected_snames=True),
        )
        connected_source = client.post(
            "/api/patches",
            json=_audio_source_patch_payload(name="Connected Stereo Source", connected_snames=True),
        )
        assert connected_effect.status_code == 201
        assert connected_source.status_code == 201
        listed = client.get("/api/patches").json()
        listed_connected_effect = next(patch for patch in listed if patch["id"] == connected_effect.json()["id"])
        listed_connected_source = next(patch for patch in listed if patch["id"] == connected_source.json()["id"])
        assert listed_connected_effect["audio_inlet_names"] == ["left", "right"]
        assert listed_connected_source["audio_outlet_names"] == ["left", "right"]

        updated = client.put(f"/api/patches/{patch_id}", json={"always_on": False})
        assert updated.status_code == 200
        assert updated.json()["always_on"] is False
        loaded = client.get(f"/api/patches/{patch_id}")
        assert loaded.status_code == 200
        assert loaded.json()["always_on"] is False


def test_template_patch_cannot_create_runtime_session(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        patch_payload = _minimal_patch_payload(name="Draft Template")
        patch_payload["is_template"] = True
        patch_payload["graph"]["nodes"] = [  # type: ignore[index]
            {"id": "n1", "opcode": "const_a", "params": {"value": 0.2}, "position": {"x": 50, "y": 50}}
        ]

        created = client.post("/api/patches", json=patch_payload)
        assert created.status_code == 201

        response = client.post("/api/sessions", json={"patch_id": created.json()["id"]})
        assert response.status_code == 422
        assert "template" in response.text


def test_patch_create_rejects_oversized_graph_document(tmp_path: Path) -> None:
    with _client(
        tmp_path,
        patch_graph_max_bytes=128,
        patch_ui_layout_max_bytes=1024,
        persisted_json_string_max_bytes=1024,
    ) as client:
        response = client.post(
            "/api/patches",
            json={
                "name": "Oversized Patch",
                "description": "",
                "schema_version": 1,
                "graph": {
                    "nodes": [],
                    "connections": [],
                    "ui_layout": {"blob": "x" * 160},
                    "engine_config": {"sr": 48000, "ksmps": 64, "nchnls": 2, "0dbfs": 1.0},
                },
            },
        )

        assert response.status_code == 422
        assert "graph exceeds maximum persisted JSON size" in response.text
        assert client.get("/api/patches").json() == []


def test_patch_update_rejects_oversized_ui_layout_without_overwriting(tmp_path: Path) -> None:
    with _client(
        tmp_path,
        patch_graph_max_bytes=4096,
        patch_ui_layout_max_bytes=128,
        persisted_json_string_max_bytes=1024,
    ) as client:
        payload = {
            "name": "Limited Layout Patch",
            "description": "",
            "schema_version": 1,
            "graph": {
                "nodes": [],
                "connections": [],
                "ui_layout": {"label": "ok"},
                "engine_config": {"sr": 48000, "ksmps": 64, "nchnls": 2, "0dbfs": 1.0},
            },
        }
        created = client.post("/api/patches", json=payload)
        assert created.status_code == 201
        patch_id = created.json()["id"]

        response = client.put(
            f"/api/patches/{patch_id}",
            json={
                "graph": {
                    **payload["graph"],
                    "ui_layout": {"blob": "x" * 180},
                }
            },
        )

        assert response.status_code == 422
        assert "graph.ui_layout exceeds maximum persisted JSON size" in response.text
        loaded = client.get(f"/api/patches/{patch_id}")
        assert loaded.status_code == 200
        assert loaded.json()["graph"]["ui_layout"] == payload["graph"]["ui_layout"]


def test_patch_rejects_oversized_nested_ui_layout_string(tmp_path: Path) -> None:
    with _client(
        tmp_path,
        patch_graph_max_bytes=4096,
        patch_ui_layout_max_bytes=1024,
        persisted_json_string_max_bytes=8,
    ) as client:
        response = client.post(
            "/api/patches",
            json={
                "name": "Nested String Patch",
                "description": "",
                "schema_version": 1,
                "graph": {
                    "nodes": [],
                    "connections": [],
                    "ui_layout": {"nested": {"blob": "x" * 9}},
                    "engine_config": {"sr": 48000, "ksmps": 64, "nchnls": 2, "0dbfs": 1.0},
                },
            },
        )

        assert response.status_code == 422
        assert "graph.ui_layout.nested.blob exceeds maximum persisted JSON string size" in response.text


def test_performance_crud_round_trips_config_payload(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        performance_config = {
            "version": 2,
            "instruments": [{"patchId": "patch-alpha", "midiChannel": 1}],
            "sequencer": {
                "bpm": 128,
                "stepCount": 16,
                "tracks": [
                    {
                        "id": "voice-1",
                        "name": "Kick",
                        "midiChannel": 1,
                        "stepCount": 16,
                        "scaleRoot": "C",
                        "scaleType": "minor",
                        "mode": "aeolian",
                        "activePad": 0,
                        "queuedPad": None,
                        "pads": [[36] + [None] * 31] + [[None] * 32 for _ in range(7)],
                        "enabled": False,
                        "queuedEnabled": None,
                    }
                ],
                "pianoRolls": [
                    {
                        "id": "piano-1",
                        "name": "Piano Roll 1",
                        "midiChannel": 2,
                        "scaleRoot": "C",
                        "scaleType": "minor",
                        "mode": "aeolian",
                        "enabled": False,
                    }
                ],
            },
        }

        create_response = client.post(
            "/api/performances",
            json={
                "name": "Live Set A",
                "description": "Main venue set",
                "config": performance_config,
            },
        )
        assert create_response.status_code == 201
        created = create_response.json()
        performance_id = created["id"]
        assert created["config"] == migrate_sequencer_timing(performance_config)

        list_response = client.get("/api/performances")
        assert list_response.status_code == 200
        assert any(item["id"] == performance_id for item in list_response.json())

        get_response = client.get(f"/api/performances/{performance_id}")
        assert get_response.status_code == 200
        assert get_response.json()["name"] == "Live Set A"
        assert get_response.json()["config"] == migrate_sequencer_timing(performance_config)

        updated_config = {
            **performance_config,
            "sequencer": {
                **performance_config["sequencer"],
                "bpm": 132,
            },
        }
        update_response = client.put(
            f"/api/performances/{performance_id}",
            json={"name": "Live Set A (Updated)", "description": "Updated arrangement", "config": updated_config},
        )
        assert update_response.status_code == 200
        updated = update_response.json()
        assert updated["name"] == "Live Set A (Updated)"
        assert updated["description"] == "Updated arrangement"
        assert updated["config"] == migrate_sequencer_timing(updated_config)

        delete_response = client.delete(f"/api/performances/{performance_id}")
        assert delete_response.status_code == 204

        missing_response = client.get(f"/api/performances/{performance_id}")
        assert missing_response.status_code == 404


@pytest.mark.parametrize("legacy", [False, True])
def test_performance_device_names_survive_storage_and_json_bundle(tmp_path: Path, legacy: bool) -> None:
    fixture = json.loads((Path(__file__).parent / "fixtures/performances/device_names.json").read_text())
    config = fixture["config"]
    config["sequencer"]["pianoRolls"][0].update(autoChordEnabled=True, autoChordSize=4)
    if legacy:
        for kind, name in fixture["legacyNames"].items():
            config["sequencer"][kind][0]["name"] = name
    with _client(tmp_path) as client:
        created = client.post("/api/performances", json={"name": "Named devices", "config": config})
        assert created.status_code == 201
        performance_id = created.json()["id"]
        assert client.get(f"/api/performances/{performance_id}").json()["config"] == migrate_sequencer_timing(migrate_arpeggiators(config))
        updated = client.put(f"/api/performances/{performance_id}", json={"config": config})
        assert updated.status_code == 200
        assert updated.json()["config"] == migrate_sequencer_timing(migrate_arpeggiators(config))
        payload = {
            "format": "orchestron.performance", "version": 1,
            "performance": {"name": "Named devices", "description": "", "config": config},
            "patch_definitions": [],
        }
        exported = client.post("/api/bundles/export/performance", json=payload)
        assert exported.status_code == 200
        assert exported.headers["x-orchestron-export-format"] == "json"
        imported = client.post("/api/bundles/import/expand", content=exported.content,
                               headers={"X-File-Name": "names.orch.json", "Content-Type": "application/json"})
        assert imported.status_code == 200
        assert imported.json()["performance"]["config"] == migrate_sequencer_timing(migrate_arpeggiators(config))


def test_performance_create_rejects_oversized_config_document(tmp_path: Path) -> None:
    with _client(
        tmp_path,
        performance_config_max_bytes=64,
        persisted_json_string_max_bytes=1024,
    ) as client:
        response = client.post(
            "/api/performances",
            json={
                "name": "Oversized Performance",
                "description": "",
                "config": {"version": 2, "blob": "x" * 80},
            },
        )

        assert response.status_code == 422
        assert "config exceeds maximum persisted JSON size" in response.text
        assert client.get("/api/performances").json() == []


def test_performance_update_rejects_oversized_nested_config_string_without_overwriting(tmp_path: Path) -> None:
    with _client(
        tmp_path,
        performance_config_max_bytes=1024,
        persisted_json_string_max_bytes=8,
    ) as client:
        created = client.post(
            "/api/performances",
            json={"name": "Limited Performance", "description": "", "config": {"version": 2, "label": "ok"}},
        )
        assert created.status_code == 201
        performance_id = created.json()["id"]

        response = client.put(
            f"/api/performances/{performance_id}",
            json={"config": {"version": 2, "nested": {"blob": "x" * 9}}},
        )

        assert response.status_code == 422
        assert "config.nested.blob exceeds maximum persisted JSON string size" in response.text
        loaded = client.get(f"/api/performances/{performance_id}")
        assert loaded.status_code == 200
        assert loaded.json()["config"] == {"version": 2, "label": "ok"}


def test_opcodes_include_markdown_documentation(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        response = client.get("/api/opcodes")
        assert response.status_code == 200

        opcodes_by_name = {item["name"]: item for item in response.json()}
        oscili = opcodes_by_name["oscili"]

        assert "documentation_markdown" in oscili
        assert "documentation_url" in oscili
        assert "oscili" in oscili["documentation_markdown"].lower()
        assert oscili["documentation_url"].startswith("https://csound.com/docs/manual/")


def test_opcodes_include_cross_modulation_and_tanh_metadata(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        response = client.get("/api/opcodes")
        assert response.status_code == 200

        opcodes_by_name = {item["name"]: item for item in response.json()}

    tanh = opcodes_by_name["tanh"]
    assert tanh["category"] == "math"
    assert tanh["documentation_url"] == "https://csound.com/docs/manual/tanh.html"
    assert tanh["template"] == "{aout} = tanh({xin})"
    assert tanh["inputs"][0]["id"] == "xin"
    assert tanh["inputs"][0]["signal_type"] == "a"
    assert tanh["inputs"][0]["accepted_signal_types"] == ["a", "k", "i"]
    assert tanh["outputs"][0]["signal_type"] == "a"

    for opcode_name in ("crossfmi", "crosspmi", "crossfmpmi"):
        opcode = opcodes_by_name[opcode_name]
        assert opcode["category"] == "fm"
        assert opcode["documentation_url"] == "https://csound.com/docs/manual/crossfm.html"
        assert opcode["icon"] == "/static/icons/vco.svg"
        assert [output["id"] for output in opcode["outputs"]] == ["a1", "a2"]
        assert [output["signal_type"] for output in opcode["outputs"]] == ["a", "a"]
        assert [input_port["id"] for input_port in opcode["inputs"]] == [
            "xfrq1",
            "xfrq2",
            "xndx1",
            "xndx2",
            "kcps",
            "ifn1",
            "ifn2",
            "iphs1",
            "iphs2",
        ]
        assert opcode["inputs"][0]["accepted_signal_types"] == ["a", "k", "i"]
        assert opcode["inputs"][4]["accepted_signal_types"] == ["k", "i"]
        assert opcode["inputs"][-2]["required"] is False
        assert opcode["inputs"][-1]["required"] is False
        assert opcode["template"].startswith(f"{{a1}}, {{a2}} {opcode_name} ")


def test_opcodes_include_stereo_reverb_metadata(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        response = client.get("/api/opcodes")
        assert response.status_code == 200

        opcodes_by_name = {item["name"]: item for item in response.json()}

    freeverb = opcodes_by_name["freeverb"]
    assert freeverb["category"] == "reverb"
    assert freeverb["documentation_url"] == "https://csound.com/docs/manual/freeverb.html"
    assert freeverb["icon"] == "/static/icons/reverb.svg"
    assert [output["id"] for output in freeverb["outputs"]] == ["aout_l", "aout_r"]
    assert [output["signal_type"] for output in freeverb["outputs"]] == ["a", "a"]
    assert [input_port["id"] for input_port in freeverb["inputs"]] == [
        "ain_l",
        "ain_r",
        "kroomsize",
        "khfdamp",
        "israte",
        "iskip",
    ]
    freeverb_inputs = {input_port["id"]: input_port for input_port in freeverb["inputs"]}
    assert freeverb_inputs["kroomsize"]["signal_type"] == "k"
    assert freeverb_inputs["kroomsize"]["default"] == 0.8
    assert freeverb_inputs["khfdamp"]["default"] == 0.35
    assert freeverb_inputs["israte"]["required"] is False
    assert freeverb_inputs["israte"]["default"] == "sr"
    assert freeverb_inputs["iskip"]["required"] is False
    assert freeverb["template"] == (
        "{aout_l}, {aout_r} freeverb {ain_l}, {ain_r}, {kroomsize}, {khfdamp}, {israte}, {iskip}"
    )

    reverbsc = opcodes_by_name["reverbsc"]
    assert reverbsc["category"] == "reverb"
    assert reverbsc["documentation_url"] == "https://csound.com/docs/manual/reverbsc.html"
    assert reverbsc["icon"] == "/static/icons/reverb.svg"
    assert [output["id"] for output in reverbsc["outputs"]] == ["aout_l", "aout_r"]
    assert [output["signal_type"] for output in reverbsc["outputs"]] == ["a", "a"]
    assert [input_port["id"] for input_port in reverbsc["inputs"]] == [
        "ain_l",
        "ain_r",
        "kfblvl",
        "kfco",
        "israte",
        "ipitchm",
        "iskip",
    ]
    reverbsc_inputs = {input_port["id"]: input_port for input_port in reverbsc["inputs"]}
    assert reverbsc_inputs["kfblvl"]["signal_type"] == "k"
    assert reverbsc_inputs["kfblvl"]["default"] == 0.85
    assert reverbsc_inputs["kfco"]["default"] == 12000
    assert reverbsc_inputs["israte"]["required"] is False
    assert reverbsc_inputs["ipitchm"]["required"] is False
    assert reverbsc_inputs["iskip"]["required"] is False
    assert reverbsc["template"] == (
        "{aout_l}, {aout_r} reverbsc {ain_l}, {ain_r}, {kfblvl}, {kfco}, {israte}, {ipitchm}, {iskip}"
    )


def test_add_opcodes_guide_exists_and_contains_key_references() -> None:
    docs_path = Path(__file__).resolve().parents[2] / "ADD_OPCODES.md"
    assert docs_path.exists()

    text = docs_path.read_text(encoding="utf-8")
    assert "https://csound.com/docs/manual/PartReference.html" in text
    assert "backend/app/data/opcodes.json" in text
    assert "backend/app/services/compiler_orchestra.py" in text
    assert "frontend/src/lib/documentation.ts" in text


def test_patch_compile_and_runtime_flow(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        patch_payload = {
            "name": "Runtime Patch",
            "description": "test",
            "schema_version": 1,
            "graph": {
                "nodes": [
                    {"id": "n1", "opcode": "midi_note", "params": {}, "position": {"x": 50, "y": 50}},
                    {
                        "id": "n2",
                        "opcode": "adsr",
                        "params": {"iatt": 0.01, "idec": 0.2, "islev": 0.6, "irel": 0.15},
                        "position": {"x": 230, "y": 50},
                    },
                    {"id": "n3", "opcode": "k_mul", "params": {}, "position": {"x": 410, "y": 50}},
                    {
                        "id": "n4",
                        "opcode": "oscili",
                        "params": {"ifn": 1},
                        "position": {"x": 580, "y": 50},
                    },
                    {"id": "n5", "opcode": "outs", "params": {}, "position": {"x": 760, "y": 50}},
                ],
                "connections": [
                    {"from_node_id": "n1", "from_port_id": "kamp", "to_node_id": "n3", "to_port_id": "a"},
                    {"from_node_id": "n2", "from_port_id": "kenv", "to_node_id": "n3", "to_port_id": "b"},
                    {"from_node_id": "n3", "from_port_id": "kout", "to_node_id": "n4", "to_port_id": "amp"},
                    {"from_node_id": "n1", "from_port_id": "kfreq", "to_node_id": "n4", "to_port_id": "freq"},
                    {"from_node_id": "n4", "from_port_id": "asig", "to_node_id": "n5", "to_port_id": "left"},
                    {"from_node_id": "n4", "from_port_id": "asig", "to_node_id": "n5", "to_port_id": "right"},
                ],
                "ui_layout": {},
                "engine_config": {"sr": 48000, "ksmps": 64, "nchnls": 2, "0dbfs": 1.0},
            },
        }

        create_patch = client.post("/api/patches", json=patch_payload)
        assert create_patch.status_code == 201
        patch_id = create_patch.json()["id"]

        create_session = client.post("/api/sessions", json={"patch_id": patch_id})
        assert create_session.status_code == 201
        session_id = create_session.json()["session_id"]

        compile_response = client.post(f"/api/sessions/{session_id}/compile")
        assert compile_response.status_code == 200
        assert "oscili" in compile_response.json()["orc"]

        start_response = client.post(f"/api/sessions/{session_id}/start")
        assert start_response.status_code == 200
        assert start_response.json()["state"] in {"running", "compiled"}

        stop_response = client.post(f"/api/sessions/{session_id}/stop")
        assert stop_response.status_code == 200
        assert stop_response.json()["state"] in {"compiled", "idle"}


def test_patch_create_rejects_control_characters_in_patch_name(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        patch_payload = {
            "name": "Bad Patch\ninstr 99",
            "description": "test",
            "schema_version": 1,
            "graph": {
                "nodes": [{"id": "n1", "opcode": "outs", "params": {}, "position": {"x": 10, "y": 10}}],
                "connections": [],
                "ui_layout": {},
                "engine_config": {"sr": 48000, "ksmps": 64, "nchnls": 2, "0dbfs": 1.0},
            },
        }

        response = client.post("/api/patches", json=patch_payload)

        assert response.status_code == 422
        assert "control characters" in response.text


def test_patch_create_rejects_control_characters_in_node_identifiers(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        patch_payload = {
            "name": "Bad Node Patch",
            "description": "test",
            "schema_version": 1,
            "graph": {
                "nodes": [
                    {"id": "n1\ninstr 99", "opcode": "const_a", "params": {"value": 0.2}, "position": {"x": 10, "y": 10}},
                    {"id": "out", "opcode": "outs", "params": {}, "position": {"x": 100, "y": 10}},
                ],
                "connections": [
                    {"from_node_id": "n1\ninstr 99", "from_port_id": "aout", "to_node_id": "out", "to_port_id": "left"}
                ],
                "ui_layout": {},
                "engine_config": {"sr": 48000, "ksmps": 64, "nchnls": 2, "0dbfs": 1.0},
            },
        }

        response = client.post("/api/patches", json=patch_payload)

        assert response.status_code == 422
        assert "control characters" in response.text


def test_patch_update_rejects_control_characters_in_patch_name(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        patch_payload = {
            "name": "Runtime Patch",
            "description": "test",
            "schema_version": 1,
            "graph": {
                "nodes": [{"id": "n1", "opcode": "outs", "params": {}, "position": {"x": 10, "y": 10}}],
                "connections": [],
                "ui_layout": {},
                "engine_config": {"sr": 48000, "ksmps": 64, "nchnls": 2, "0dbfs": 1.0},
            },
        }
        create_patch = client.post("/api/patches", json=patch_payload)
        assert create_patch.status_code == 201

        response = client.put(
            f"/api/patches/{create_patch.json()['id']}",
            json={"name": "Updated\ninstr 99"},
        )

        assert response.status_code == 422
        assert "control characters" in response.text


def test_legacy_patch_engine_rates_are_ignored(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        patch_payload = {
            "name": "Engine Rate Patch",
            "description": "engine config test",
            "schema_version": 1,
            "graph": {
                "nodes": [
                    {"id": "n1", "opcode": "const_a", "params": {"value": 0.2}, "position": {"x": 50, "y": 50}},
                    {"id": "n2", "opcode": "outs", "params": {}, "position": {"x": 240, "y": 50}},
                ],
                "connections": [
                    {"from_node_id": "n1", "from_port_id": "aout", "to_node_id": "n2", "to_port_id": "left"},
                    {"from_node_id": "n1", "from_port_id": "aout", "to_node_id": "n2", "to_port_id": "right"},
                ],
                "ui_layout": {},
                "engine_config": {"sr": 44100, "control_rate": 4400, "ksmps": 1, "nchnls": 2, "0dbfs": 1.0},
            },
        }

        create_patch = client.post("/api/patches", json=patch_payload)
        assert create_patch.status_code == 201
        patch_id = create_patch.json()["id"]

        create_session = client.post("/api/sessions", json={"patch_id": patch_id})
        assert create_session.status_code == 201
        session_id = create_session.json()["session_id"]

        compile_response = client.post(f"/api/sessions/{session_id}/compile")
        assert compile_response.status_code == 200
        orc = compile_response.json()["orc"]

        assert "sr = 48000" in orc
        assert "ksmps = 32" in orc


def test_patch_defaults_compile_to_48khz_and_32_ksmps(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        patch_payload = {
            "name": "Default Engine Patch",
            "description": "default engine config test",
            "schema_version": 1,
            "graph": {
                "nodes": [
                    {"id": "n1", "opcode": "const_a", "params": {"value": 0.2}, "position": {"x": 50, "y": 50}},
                    {"id": "n2", "opcode": "outs", "params": {}, "position": {"x": 240, "y": 50}},
                ],
                "connections": [
                    {"from_node_id": "n1", "from_port_id": "aout", "to_node_id": "n2", "to_port_id": "left"},
                    {"from_node_id": "n1", "from_port_id": "aout", "to_node_id": "n2", "to_port_id": "right"},
                ],
                "ui_layout": {},
            },
        }

        create_patch = client.post("/api/patches", json=patch_payload)
        assert create_patch.status_code == 201
        created_graph = create_patch.json()["graph"]
        assert "engine_config" not in created_graph
        patch_id = create_patch.json()["id"]

        create_session = client.post("/api/sessions", json={"patch_id": patch_id})
        assert create_session.status_code == 201
        session_id = create_session.json()["session_id"]

        compile_response = client.post(f"/api/sessions/{session_id}/compile")
        assert compile_response.status_code == 200
        orc = compile_response.json()["orc"]

        assert "sr = 48000" in orc
        assert "ksmps = 32" in orc


def test_compile_uses_input_formula_for_multi_inbound_input(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        patch_payload = {
            "name": "Formula Merge Patch",
            "description": "multi-input formula",
            "schema_version": 1,
            "graph": {
                "nodes": [
                    {"id": "c1", "opcode": "const_k", "params": {"value": 0.2}, "position": {"x": 40, "y": 40}},
                    {"id": "c2", "opcode": "const_k", "params": {"value": 0.6}, "position": {"x": 40, "y": 150}},
                    {"id": "c3", "opcode": "const_k", "params": {"value": 2}, "position": {"x": 40, "y": 260}},
                    {"id": "m1", "opcode": "k_mul", "params": {}, "position": {"x": 240, "y": 100}},
                    {"id": "k2a", "opcode": "k_to_a", "params": {}, "position": {"x": 430, "y": 100}},
                    {"id": "out", "opcode": "outs", "params": {}, "position": {"x": 610, "y": 100}},
                ],
                "connections": [
                    {"from_node_id": "c1", "from_port_id": "kout", "to_node_id": "m1", "to_port_id": "a"},
                    {"from_node_id": "c2", "from_port_id": "kout", "to_node_id": "m1", "to_port_id": "a"},
                    {"from_node_id": "c3", "from_port_id": "kout", "to_node_id": "m1", "to_port_id": "b"},
                    {"from_node_id": "m1", "from_port_id": "kout", "to_node_id": "k2a", "to_port_id": "kin"},
                    {"from_node_id": "k2a", "from_port_id": "aout", "to_node_id": "out", "to_port_id": "left"},
                    {"from_node_id": "k2a", "from_port_id": "aout", "to_node_id": "out", "to_port_id": "right"},
                ],
                "ui_layout": {
                    "input_formulas": {
                        "m1::a": {
                            "expression": "in1 + (in2 * 0.5)",
                            "inputs": [
                                {"token": "in1", "from_node_id": "c1", "from_port_id": "kout"},
                                {"token": "in2", "from_node_id": "c2", "from_port_id": "kout"},
                            ],
                        }
                    }
                },
                "engine_config": {"sr": 48000, "ksmps": 64, "nchnls": 2, "0dbfs": 1.0},
            },
        }

        create_patch = client.post("/api/patches", json=patch_payload)
        assert create_patch.status_code == 201
        patch_id = create_patch.json()["id"]

        create_session = client.post("/api/sessions", json={"patch_id": patch_id})
        assert create_session.status_code == 201
        session_id = create_session.json()["session_id"]

        compile_response = client.post(f"/api/sessions/{session_id}/compile")
        assert compile_response.status_code == 200
        compiled_orc = compile_response.json()["orc"]

        lines = compiled_orc.splitlines()
        formula_line = ""
        for index, line in enumerate(lines):
            if "; node:m1 opcode:k_mul" in line and index + 1 < len(lines):
                formula_line = lines[index + 1].strip()
                break

        assert formula_line
        assert "k_c1_kout" in formula_line
        assert "k_c2_kout" in formula_line
        assert "0.5" in formula_line
        assert "k_c3_kout" in formula_line


def test_compile_defaults_to_sum_for_multi_inbound_without_formula(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        patch_payload = {
            "name": "Default Merge Patch",
            "description": "implicit sum for multi-input",
            "schema_version": 1,
            "graph": {
                "nodes": [
                    {"id": "c1", "opcode": "const_k", "params": {"value": 0.2}, "position": {"x": 40, "y": 40}},
                    {"id": "c2", "opcode": "const_k", "params": {"value": 0.6}, "position": {"x": 40, "y": 150}},
                    {"id": "c3", "opcode": "const_k", "params": {"value": 2}, "position": {"x": 40, "y": 260}},
                    {"id": "m1", "opcode": "k_mul", "params": {}, "position": {"x": 240, "y": 100}},
                    {"id": "k2a", "opcode": "k_to_a", "params": {}, "position": {"x": 430, "y": 100}},
                    {"id": "out", "opcode": "outs", "params": {}, "position": {"x": 610, "y": 100}},
                ],
                "connections": [
                    {"from_node_id": "c1", "from_port_id": "kout", "to_node_id": "m1", "to_port_id": "a"},
                    {"from_node_id": "c2", "from_port_id": "kout", "to_node_id": "m1", "to_port_id": "a"},
                    {"from_node_id": "c3", "from_port_id": "kout", "to_node_id": "m1", "to_port_id": "b"},
                    {"from_node_id": "m1", "from_port_id": "kout", "to_node_id": "k2a", "to_port_id": "kin"},
                    {"from_node_id": "k2a", "from_port_id": "aout", "to_node_id": "out", "to_port_id": "left"},
                    {"from_node_id": "k2a", "from_port_id": "aout", "to_node_id": "out", "to_port_id": "right"},
                ],
                "ui_layout": {},
                "engine_config": {"sr": 48000, "ksmps": 64, "nchnls": 2, "0dbfs": 1.0},
            },
        }

        create_patch = client.post("/api/patches", json=patch_payload)
        assert create_patch.status_code == 201
        patch_id = create_patch.json()["id"]

        create_session = client.post("/api/sessions", json={"patch_id": patch_id})
        assert create_session.status_code == 201
        session_id = create_session.json()["session_id"]

        compile_response = client.post(f"/api/sessions/{session_id}/compile")
        assert compile_response.status_code == 200
        compiled_orc = compile_response.json()["orc"]

        lines = compiled_orc.splitlines()
        formula_line = ""
        for index, line in enumerate(lines):
            if "; node:m1 opcode:k_mul" in line and index + 1 < len(lines):
                formula_line = lines[index + 1].strip()
                break

        assert formula_line
        assert "k_c1_kout" in formula_line
        assert "k_c2_kout" in formula_line
        assert "+" in formula_line


def test_compile_supports_unary_functions_in_input_formula(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        patch_payload = {
            "name": "Unary Function Formula Patch",
            "description": "input formula unary functions",
            "schema_version": 1,
            "graph": {
                "nodes": [
                    {"id": "c1", "opcode": "const_k", "params": {"value": -0.2}, "position": {"x": 40, "y": 40}},
                    {"id": "c2", "opcode": "const_k", "params": {"value": 0.6}, "position": {"x": 40, "y": 150}},
                    {"id": "c3", "opcode": "const_k", "params": {"value": 2}, "position": {"x": 40, "y": 260}},
                    {"id": "m1", "opcode": "k_mul", "params": {}, "position": {"x": 240, "y": 100}},
                    {"id": "k2a", "opcode": "k_to_a", "params": {}, "position": {"x": 430, "y": 100}},
                    {"id": "out", "opcode": "outs", "params": {}, "position": {"x": 610, "y": 100}},
                ],
                "connections": [
                    {"from_node_id": "c1", "from_port_id": "kout", "to_node_id": "m1", "to_port_id": "a"},
                    {"from_node_id": "c2", "from_port_id": "kout", "to_node_id": "m1", "to_port_id": "a"},
                    {"from_node_id": "c3", "from_port_id": "kout", "to_node_id": "m1", "to_port_id": "b"},
                    {"from_node_id": "m1", "from_port_id": "kout", "to_node_id": "k2a", "to_port_id": "kin"},
                    {"from_node_id": "k2a", "from_port_id": "aout", "to_node_id": "out", "to_port_id": "left"},
                    {"from_node_id": "k2a", "from_port_id": "aout", "to_node_id": "out", "to_port_id": "right"},
                ],
                "ui_layout": {
                    "input_formulas": {
                        "m1::a": {
                            "expression": "floor(abs(in1) + ceil(ampdb(dbamp(in2)) * 0.5))",
                            "inputs": [
                                {"token": "in1", "from_node_id": "c1", "from_port_id": "kout"},
                                {"token": "in2", "from_node_id": "c2", "from_port_id": "kout"},
                            ],
                        }
                    }
                },
                "engine_config": {"sr": 48000, "ksmps": 64, "nchnls": 2, "0dbfs": 1.0},
            },
        }

        create_patch = client.post("/api/patches", json=patch_payload)
        assert create_patch.status_code == 201
        patch_id = create_patch.json()["id"]

        create_session = client.post("/api/sessions", json={"patch_id": patch_id})
        assert create_session.status_code == 201
        session_id = create_session.json()["session_id"]

        compile_response = client.post(f"/api/sessions/{session_id}/compile")
        assert compile_response.status_code == 200
        compiled_orc = compile_response.json()["orc"]

        lines = compiled_orc.splitlines()
        formula_line = ""
        for index, line in enumerate(lines):
            if "; node:m1 opcode:k_mul" in line and index + 1 < len(lines):
                formula_line = lines[index + 1].strip()
                break

        assert formula_line
        assert "abs(" in formula_line
        assert "ampdb(" in formula_line
        assert "dbamp(" in formula_line
        assert "ceil(" in formula_line
        assert "floor(" in formula_line
        assert "k_c1_kout" in formula_line
        assert "k_c2_kout" in formula_line
        assert "k_c3_kout" in formula_line


def test_compile_uses_input_formula_for_single_inbound_input(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        patch_payload = {
            "name": "Single Input Formula Patch",
            "description": "single-input scaling formula",
            "schema_version": 1,
            "graph": {
                "nodes": [
                    {"id": "c1", "opcode": "const_k", "params": {"value": 0.8}, "position": {"x": 40, "y": 40}},
                    {"id": "c2", "opcode": "const_k", "params": {"value": 2}, "position": {"x": 40, "y": 150}},
                    {"id": "m1", "opcode": "k_mul", "params": {}, "position": {"x": 240, "y": 100}},
                    {"id": "k2a", "opcode": "k_to_a", "params": {}, "position": {"x": 430, "y": 100}},
                    {"id": "out", "opcode": "outs", "params": {}, "position": {"x": 610, "y": 100}},
                ],
                "connections": [
                    {"from_node_id": "c1", "from_port_id": "kout", "to_node_id": "m1", "to_port_id": "a"},
                    {"from_node_id": "c2", "from_port_id": "kout", "to_node_id": "m1", "to_port_id": "b"},
                    {"from_node_id": "m1", "from_port_id": "kout", "to_node_id": "k2a", "to_port_id": "kin"},
                    {"from_node_id": "k2a", "from_port_id": "aout", "to_node_id": "out", "to_port_id": "left"},
                    {"from_node_id": "k2a", "from_port_id": "aout", "to_node_id": "out", "to_port_id": "right"},
                ],
                "ui_layout": {
                    "input_formulas": {
                        "m1::a": {
                            "expression": "0.5 * in1",
                            "inputs": [
                                {"token": "in1", "from_node_id": "c1", "from_port_id": "kout"},
                            ],
                        }
                    }
                },
                "engine_config": {"sr": 48000, "ksmps": 64, "nchnls": 2, "0dbfs": 1.0},
            },
        }

        create_patch = client.post("/api/patches", json=patch_payload)
        assert create_patch.status_code == 201
        patch_id = create_patch.json()["id"]

        create_session = client.post("/api/sessions", json={"patch_id": patch_id})
        assert create_session.status_code == 201
        session_id = create_session.json()["session_id"]

        compile_response = client.post(f"/api/sessions/{session_id}/compile")
        assert compile_response.status_code == 200
        compiled_orc = compile_response.json()["orc"]

        lines = compiled_orc.splitlines()
        formula_line = ""
        for index, line in enumerate(lines):
            if "; node:m1 opcode:k_mul" in line and index + 1 < len(lines):
                formula_line = lines[index + 1].strip()
                break

        assert formula_line
        assert "k_c1_kout" in formula_line
        assert "0.5" in formula_line
        assert "k_c2_kout" in formula_line


@pytest.mark.parametrize("expression", ["0.75", "sr >= 44100 && !0 ? limit(0.75, 0, 1) : 0"])
def test_compile_uses_constant_input_formula_without_inbound_connection(tmp_path: Path, expression: str) -> None:
    with _client(tmp_path) as client:
        patch_payload = {
            "name": "Constant Formula Patch",
            "description": "constant formula on required input",
            "schema_version": 1,
            "graph": {
                "nodes": [
                    {"id": "c2", "opcode": "const_k", "params": {"value": 2}, "position": {"x": 40, "y": 150}},
                    {"id": "m1", "opcode": "k_mul", "params": {}, "position": {"x": 240, "y": 100}},
                    {"id": "k2a", "opcode": "k_to_a", "params": {}, "position": {"x": 430, "y": 100}},
                    {"id": "out", "opcode": "outs", "params": {}, "position": {"x": 610, "y": 100}},
                ],
                "connections": [
                    {"from_node_id": "c2", "from_port_id": "kout", "to_node_id": "m1", "to_port_id": "b"},
                    {"from_node_id": "m1", "from_port_id": "kout", "to_node_id": "k2a", "to_port_id": "kin"},
                    {"from_node_id": "k2a", "from_port_id": "aout", "to_node_id": "out", "to_port_id": "left"},
                    {"from_node_id": "k2a", "from_port_id": "aout", "to_node_id": "out", "to_port_id": "right"},
                ],
                "ui_layout": {
                    "input_formulas": {
                        "m1::a": {
                            "expression": expression,
                            "inputs": [],
                        }
                    }
                },
                "engine_config": {"sr": 48000, "ksmps": 64, "nchnls": 2, "0dbfs": 1.0},
            },
        }

        create_patch = client.post("/api/patches", json=patch_payload)
        assert create_patch.status_code == 201
        patch_id = create_patch.json()["id"]

        create_session = client.post("/api/sessions", json={"patch_id": patch_id})
        assert create_session.status_code == 201
        session_id = create_session.json()["session_id"]

        compile_response = client.post(f"/api/sessions/{session_id}/compile")
        assert compile_response.status_code == 200
        compiled_orc = compile_response.json()["orc"]

        lines = compiled_orc.splitlines()
        formula_line = ""
        for index, line in enumerate(lines):
            if "; node:m1 opcode:k_mul" in line and index + 1 < len(lines):
                formula_line = lines[index + 1].strip()
                break

        assert formula_line
        assert "0.75" in formula_line
        assert "k_c2_kout" in formula_line


def test_compile_supports_sr_literal_in_input_formula(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        patch_payload = {
            "name": "SR Literal Formula Patch",
            "description": "formula can reference configured sample rate",
            "schema_version": 1,
            "graph": {
                "nodes": [
                    {"id": "c2", "opcode": "const_k", "params": {"value": 2}, "position": {"x": 40, "y": 150}},
                    {"id": "m1", "opcode": "k_mul", "params": {}, "position": {"x": 240, "y": 100}},
                    {"id": "k2a", "opcode": "k_to_a", "params": {}, "position": {"x": 430, "y": 100}},
                    {"id": "out", "opcode": "outs", "params": {}, "position": {"x": 610, "y": 100}},
                ],
                "connections": [
                    {"from_node_id": "c2", "from_port_id": "kout", "to_node_id": "m1", "to_port_id": "b"},
                    {"from_node_id": "m1", "from_port_id": "kout", "to_node_id": "k2a", "to_port_id": "kin"},
                    {"from_node_id": "k2a", "from_port_id": "aout", "to_node_id": "out", "to_port_id": "left"},
                    {"from_node_id": "k2a", "from_port_id": "aout", "to_node_id": "out", "to_port_id": "right"},
                ],
                "ui_layout": {
                    "input_formulas": {
                        "m1::a": {
                            "expression": "sr / 2",
                            "inputs": [],
                        }
                    }
                },
                "engine_config": {"sr": 48000, "ksmps": 64, "nchnls": 2, "0dbfs": 1.0},
            },
        }

        create_patch = client.post("/api/patches", json=patch_payload)
        assert create_patch.status_code == 201
        patch_id = create_patch.json()["id"]

        create_session = client.post("/api/sessions", json={"patch_id": patch_id})
        assert create_session.status_code == 201
        session_id = create_session.json()["session_id"]

        compile_response = client.post(f"/api/sessions/{session_id}/compile")
        assert compile_response.status_code == 200
        compiled_orc = compile_response.json()["orc"]
        assert "sr = 48000" in compiled_orc

        lines = compiled_orc.splitlines()
        formula_line = ""
        for index, line in enumerate(lines):
            if "; node:m1 opcode:k_mul" in line and index + 1 < len(lines):
                formula_line = lines[index + 1].strip()
                break

        assert formula_line
        assert "sr" in formula_line
        assert "/ 2" in formula_line
        assert "k_c2_kout" in formula_line


def test_compile_rejects_invalid_input_formula(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        patch_payload = {
            "name": "Broken Formula Patch",
            "description": "unknown token in formula",
            "schema_version": 1,
            "graph": {
                "nodes": [
                    {"id": "c1", "opcode": "const_k", "params": {"value": 0.2}, "position": {"x": 40, "y": 40}},
                    {"id": "c2", "opcode": "const_k", "params": {"value": 0.6}, "position": {"x": 40, "y": 150}},
                    {"id": "c3", "opcode": "const_k", "params": {"value": 2}, "position": {"x": 40, "y": 260}},
                    {"id": "m1", "opcode": "k_mul", "params": {}, "position": {"x": 240, "y": 100}},
                    {"id": "k2a", "opcode": "k_to_a", "params": {}, "position": {"x": 430, "y": 100}},
                    {"id": "out", "opcode": "outs", "params": {}, "position": {"x": 610, "y": 100}},
                ],
                "connections": [
                    {"from_node_id": "c1", "from_port_id": "kout", "to_node_id": "m1", "to_port_id": "a"},
                    {"from_node_id": "c2", "from_port_id": "kout", "to_node_id": "m1", "to_port_id": "a"},
                    {"from_node_id": "c3", "from_port_id": "kout", "to_node_id": "m1", "to_port_id": "b"},
                    {"from_node_id": "m1", "from_port_id": "kout", "to_node_id": "k2a", "to_port_id": "kin"},
                    {"from_node_id": "k2a", "from_port_id": "aout", "to_node_id": "out", "to_port_id": "left"},
                    {"from_node_id": "k2a", "from_port_id": "aout", "to_node_id": "out", "to_port_id": "right"},
                ],
                "ui_layout": {
                    "input_formulas": {
                        "m1::a": {
                            "expression": "in1 + in9",
                            "inputs": [
                                {"token": "in1", "from_node_id": "c1", "from_port_id": "kout"},
                                {"token": "in2", "from_node_id": "c2", "from_port_id": "kout"},
                            ],
                        }
                    }
                },
                "engine_config": {"sr": 48000, "ksmps": 64, "nchnls": 2, "0dbfs": 1.0},
            },
        }

        create_patch = client.post("/api/patches", json=patch_payload)
        assert create_patch.status_code == 201
        patch_id = create_patch.json()["id"]

        create_session = client.post("/api/sessions", json={"patch_id": patch_id})
        assert create_session.status_code == 201
        session_id = create_session.json()["session_id"]

        compile_response = client.post(f"/api/sessions/{session_id}/compile")
        assert compile_response.status_code == 422
        diagnostics = compile_response.json()["detail"]["diagnostics"]
        assert any("unknown input token 'in9'" in item for item in diagnostics)


def test_const_nodes_use_node_params_without_value_input_port(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        opcodes_response = client.get("/api/opcodes")
        assert opcodes_response.status_code == 200
        opcodes_by_name = {item["name"]: item for item in opcodes_response.json()}
        assert opcodes_by_name["const_a"]["inputs"] == []
        assert opcodes_by_name["const_i"]["inputs"] == []
        assert opcodes_by_name["const_k"]["inputs"] == []
        assert opcodes_by_name["const_s"]["inputs"] == []
        const_s_outputs = {item["id"]: item for item in opcodes_by_name["const_s"]["outputs"]}
        assert const_s_outputs["sout"]["signal_type"] == "S"
        assert opcodes_by_name["const_s"]["documentation_url"] == "https://csound.com/docs/manual/PartOpcodesOverview.html"

        patch_payload = {
            "name": "Const Patch",
            "description": "const node control",
            "schema_version": 1,
            "graph": {
                "nodes": [
                    {"id": "n1", "opcode": "const_a", "params": {"value": 0.25}, "position": {"x": 50, "y": 50}},
                    {"id": "n2", "opcode": "outs", "params": {}, "position": {"x": 220, "y": 50}},
                    {"id": "n3", "opcode": "const_s", "params": {"value": "left_bus"}, "position": {"x": 50, "y": 150}},
                    {"id": "n4", "opcode": "outleta", "params": {}, "position": {"x": 220, "y": 150}},
                ],
                "connections": [
                    {"from_node_id": "n1", "from_port_id": "aout", "to_node_id": "n2", "to_port_id": "left"},
                    {"from_node_id": "n1", "from_port_id": "aout", "to_node_id": "n2", "to_port_id": "right"},
                    {"from_node_id": "n1", "from_port_id": "aout", "to_node_id": "n4", "to_port_id": "asignal"},
                    {"from_node_id": "n3", "from_port_id": "sout", "to_node_id": "n4", "to_port_id": "sname"},
                ],
                "ui_layout": {},
                "engine_config": {"sr": 48000, "ksmps": 64, "nchnls": 2, "0dbfs": 1.0},
            },
        }

        create_patch = client.post("/api/patches", json=patch_payload)
        assert create_patch.status_code == 201
        patch_id = create_patch.json()["id"]

        create_session = client.post("/api/sessions", json={"patch_id": patch_id})
        assert create_session.status_code == 201
        session_id = create_session.json()["session_id"]

        compile_response = client.post(f"/api/sessions/{session_id}/compile")
        assert compile_response.status_code == 200
        compiled_orc = compile_response.json()["orc"]
        assert 'S_n3_sout_1 = "left_bus"' in compiled_orc
        assert "outleta S_n3_sout_1, a_n1_aout_1" in compiled_orc
        assert " = 0.25" in compile_response.json()["orc"]


def test_midi_opcodes_and_vco_compile_flow(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        opcodes_response = client.get("/api/opcodes")
        assert opcodes_response.status_code == 200
        opcodes_by_name = {item["name"]: item for item in opcodes_response.json()}
        assert opcodes_by_name["ampmidi"]["category"] == "midi"
        assert opcodes_by_name["ampmidi"]["outputs"][0]["signal_type"] == "i"
        ampmidi_inputs = {item["id"]: item for item in opcodes_by_name["ampmidi"]["inputs"]}
        assert ampmidi_inputs["ifn"]["required"] is False
        assert opcodes_by_name["ampmidicurve"]["category"] == "midi"
        assert opcodes_by_name["ampmidicurve"]["outputs"][0]["signal_type"] == "k"
        assert opcodes_by_name["ampmidid"]["category"] == "midi"
        assert opcodes_by_name["ampmidid"]["outputs"][0]["signal_type"] == "k"
        assert opcodes_by_name["cpsmidi"]["category"] == "midi"
        assert opcodes_by_name["cpsmidi"]["outputs"][0]["signal_type"] == "i"
        assert opcodes_by_name["midictrl"]["category"] == "midi"
        assert opcodes_by_name["notnum"]["category"] == "midi"
        assert opcodes_by_name["notnum"]["outputs"][0]["signal_type"] == "i"
        assert opcodes_by_name["vco"]["category"] == "oscillator"
        assert opcodes_by_name["ftgen"]["category"] == "tables"
        assert opcodes_by_name["ftgen"]["outputs"][0]["signal_type"] == "i"
        vco_inputs = {item["id"]: item for item in opcodes_by_name["vco"]["inputs"]}
        assert vco_inputs["ifn"]["required"] is False
        assert vco_inputs["iwave"]["required"] is False
        assert vco_inputs["freq"]["required"] is True

        patch_payload = {
            "name": "VCO MIDI Patch",
            "description": "cpsmidi + midictrl driving vco",
            "schema_version": 1,
            "graph": {
                "nodes": [
                    {"id": "n1", "opcode": "cpsmidi", "params": {}, "position": {"x": 40, "y": 40}},
                    {
                        "id": "n2",
                        "opcode": "midictrl",
                        "params": {"inum": 1, "imin": 0, "imax": 0.4},
                        "position": {"x": 200, "y": 160},
                    },
                    {"id": "n3", "opcode": "vco", "params": {"iwave": 1}, "position": {"x": 360, "y": 40}},
                    {"id": "n4", "opcode": "outs", "params": {}, "position": {"x": 600, "y": 40}},
                ],
                "connections": [
                    {"from_node_id": "n1", "from_port_id": "kfreq", "to_node_id": "n3", "to_port_id": "freq"},
                    {"from_node_id": "n2", "from_port_id": "kval", "to_node_id": "n3", "to_port_id": "amp"},
                    {"from_node_id": "n3", "from_port_id": "asig", "to_node_id": "n4", "to_port_id": "left"},
                    {"from_node_id": "n3", "from_port_id": "asig", "to_node_id": "n4", "to_port_id": "right"},
                ],
                "ui_layout": {},
                "engine_config": {"sr": 48000, "ksmps": 64, "nchnls": 2, "0dbfs": 1.0},
            },
        }

        create_patch = client.post("/api/patches", json=patch_payload)
        assert create_patch.status_code == 201
        patch_id = create_patch.json()["id"]

        create_session = client.post("/api/sessions", json={"patch_id": patch_id})
        assert create_session.status_code == 201
        session_id = create_session.json()["session_id"]

        compile_response = client.post(f"/api/sessions/{session_id}/compile")
        assert compile_response.status_code == 200
        compiled_orc = compile_response.json()["orc"]
        compiled_csd = compile_response.json()["csd"]
        assert "cpsmidi" in compiled_orc
        assert "f 1 0 16384 10 1" in compiled_csd
        cpsmidi_line = next(line.strip() for line in orc_code_lines(compiled_orc) if " cpsmidi" in line)
        assert cpsmidi_line.startswith("i_")
        assert "midictrl" in compiled_orc
        vco_line = next(line.strip() for line in orc_code_lines(compiled_orc) if " vco " in line)
        assert vco_line.endswith(", 0.5")
        assert not vco_line.endswith(", 0.5, 0")


def test_vco_accepts_audio_rate_frequency_input(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        patch_payload = {
            "name": "Audio Rate Freq Mod",
            "description": "oscili audio output drives vco frequency",
            "schema_version": 1,
            "graph": {
                "nodes": [
                    {"id": "n1", "opcode": "const_k", "params": {"value": 0.2}, "position": {"x": 40, "y": 40}},
                    {"id": "n2", "opcode": "const_k", "params": {"value": 3}, "position": {"x": 40, "y": 180}},
                    {"id": "n3", "opcode": "oscili", "params": {"amp": 440, "ifn": 1}, "position": {"x": 250, "y": 180}},
                    {"id": "n4", "opcode": "vco", "params": {"iwave": 1}, "position": {"x": 460, "y": 40}},
                    {"id": "n5", "opcode": "outs", "params": {}, "position": {"x": 660, "y": 40}},
                ],
                "connections": [
                    {"from_node_id": "n1", "from_port_id": "kout", "to_node_id": "n4", "to_port_id": "amp"},
                    {"from_node_id": "n2", "from_port_id": "kout", "to_node_id": "n3", "to_port_id": "freq"},
                    {"from_node_id": "n3", "from_port_id": "asig", "to_node_id": "n4", "to_port_id": "freq"},
                    {"from_node_id": "n4", "from_port_id": "asig", "to_node_id": "n5", "to_port_id": "left"},
                    {"from_node_id": "n4", "from_port_id": "asig", "to_node_id": "n5", "to_port_id": "right"},
                ],
                "ui_layout": {},
                "engine_config": {"sr": 48000, "ksmps": 64, "nchnls": 2, "0dbfs": 1.0},
            },
        }

        create_patch = client.post("/api/patches", json=patch_payload)
        assert create_patch.status_code == 201
        patch_id = create_patch.json()["id"]

        create_session = client.post("/api/sessions", json={"patch_id": patch_id})
        assert create_session.status_code == 201
        session_id = create_session.json()["session_id"]

        compile_response = client.post(f"/api/sessions/{session_id}/compile")
        assert compile_response.status_code == 200
        compiled_orc = compile_response.json()["orc"]
        assert " oscili " in compiled_orc
        vco_line = next(line.strip() for line in orc_code_lines(compiled_orc) if " vco " in line)
        assert vco_line.endswith(", 0.5")
        assert not vco_line.endswith(", 0.5, 0")


def test_vco_with_explicit_ifn_keeps_function_table_argument(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        patch_payload = {
            "name": "VCO Explicit Ifn",
            "description": "vco ifn is only emitted when explicitly provided",
            "schema_version": 1,
            "graph": {
                "nodes": [
                    {"id": "n1", "opcode": "const_k", "params": {"value": 0.2}, "position": {"x": 40, "y": 40}},
                    {"id": "n2", "opcode": "const_i", "params": {"value": 5}, "position": {"x": 40, "y": 150}},
                    {"id": "n3", "opcode": "vco", "params": {"iwave": 1}, "position": {"x": 260, "y": 40}},
                    {"id": "n4", "opcode": "outs", "params": {}, "position": {"x": 500, "y": 40}},
                ],
                "connections": [
                    {"from_node_id": "n1", "from_port_id": "kout", "to_node_id": "n3", "to_port_id": "amp"},
                    {"from_node_id": "n2", "from_port_id": "iout", "to_node_id": "n3", "to_port_id": "freq"},
                    {"from_node_id": "n2", "from_port_id": "iout", "to_node_id": "n3", "to_port_id": "ifn"},
                    {"from_node_id": "n3", "from_port_id": "asig", "to_node_id": "n4", "to_port_id": "left"},
                    {"from_node_id": "n3", "from_port_id": "asig", "to_node_id": "n4", "to_port_id": "right"},
                ],
                "ui_layout": {},
                "engine_config": {"sr": 48000, "ksmps": 64, "nchnls": 2, "0dbfs": 1.0},
            },
        }

        create_patch = client.post("/api/patches", json=patch_payload)
        assert create_patch.status_code == 201
        patch_id = create_patch.json()["id"]

        create_session = client.post("/api/sessions", json={"patch_id": patch_id})
        assert create_session.status_code == 201
        session_id = create_session.json()["session_id"]

        compile_response = client.post(f"/api/sessions/{session_id}/compile")
        assert compile_response.status_code == 200
        compiled_orc = compile_response.json()["orc"]
        vco_line = next(line.strip() for line in orc_code_lines(compiled_orc) if " vco " in line)
        assert vco_line.endswith(", 0.5, i_n2_iout_1")


def test_syncphasor_compile_flow(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        patch_payload = {
            "name": "Syncphasor Patch",
            "description": "syncphasor schema and compile coverage",
            "schema_version": 1,
            "graph": {
                "nodes": [
                    {"id": "n1", "opcode": "const_a", "params": {"value": 0.0}, "position": {"x": 40, "y": 160}},
                    {"id": "n2", "opcode": "syncphasor", "params": {"xcps": 55, "iphs": 0.25}, "position": {"x": 260, "y": 80}},
                    {"id": "n3", "opcode": "outs", "params": {}, "position": {"x": 520, "y": 80}},
                ],
                "connections": [
                    {"from_node_id": "n1", "from_port_id": "aout", "to_node_id": "n2", "to_port_id": "asyncin"},
                    {"from_node_id": "n2", "from_port_id": "asyncout", "to_node_id": "n3", "to_port_id": "left"},
                    {"from_node_id": "n2", "from_port_id": "aphase", "to_node_id": "n3", "to_port_id": "right"},
                ],
                "ui_layout": {},
                "engine_config": {"sr": 48000, "ksmps": 64, "nchnls": 2, "0dbfs": 1.0},
            },
        }

        create_patch = client.post("/api/patches", json=patch_payload)
        assert create_patch.status_code == 201
        patch_id = create_patch.json()["id"]

        create_session = client.post("/api/sessions", json={"patch_id": patch_id})
        assert create_session.status_code == 201
        session_id = create_session.json()["session_id"]

        compile_response = client.post(f"/api/sessions/{session_id}/compile")
        assert compile_response.status_code == 200
        compiled_orc = compile_response.json()["orc"]

        syncphasor_line = next(line.strip() for line in orc_code_lines(compiled_orc) if " syncphasor " in line)
        outputs_fragment = syncphasor_line.split(" syncphasor ", 1)[0]
        assert "," in outputs_fragment
        assert syncphasor_line.endswith(", 0.25")


def test_platerev_compile_flow(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        patch_payload = {
            "name": "Platerev Patch",
            "description": "platerev schema and compile coverage",
            "schema_version": 1,
            "graph": {
                "nodes": [
                    {"id": "n1", "opcode": "const_a", "params": {"value": 0.05}, "position": {"x": 40, "y": 120}},
                    {
                        "id": "n2",
                        "opcode": "platerev",
                        "params": {"itabexcite": 1, "itabouts": 1, "kbndry": 0.9, "aexcite2": 0},
                        "position": {"x": 280, "y": 60},
                    },
                    {"id": "n3", "opcode": "outs", "params": {}, "position": {"x": 580, "y": 60}},
                ],
                "connections": [
                    {"from_node_id": "n1", "from_port_id": "aout", "to_node_id": "n2", "to_port_id": "aexcite1"},
                    {"from_node_id": "n2", "from_port_id": "aleft", "to_node_id": "n3", "to_port_id": "left"},
                    {"from_node_id": "n2", "from_port_id": "aright", "to_node_id": "n3", "to_port_id": "right"},
                ],
                "ui_layout": {},
                "engine_config": {"sr": 48000, "ksmps": 64, "nchnls": 2, "0dbfs": 1.0},
            },
        }

        create_patch = client.post("/api/patches", json=patch_payload)
        assert create_patch.status_code == 201
        patch_id = create_patch.json()["id"]

        create_session = client.post("/api/sessions", json={"patch_id": patch_id})
        assert create_session.status_code == 201
        session_id = create_session.json()["session_id"]

        compile_response = client.post(f"/api/sessions/{session_id}/compile")
        assert compile_response.status_code == 200
        compiled_orc = compile_response.json()["orc"]
        assert "__VS_OPTIONAL_OMIT__" not in compiled_orc

        platerev_line = next(line.strip() for line in orc_code_lines(compiled_orc) if " platerev " in line)
        outputs_fragment = platerev_line.split(" platerev ", 1)[0]
        assert "," in outputs_fragment
        assert "platerev 1, 1, 0.9" in platerev_line
        assert "a_n1_aout" in platerev_line
        assert platerev_line.rsplit(", ", 1)[1].startswith("a_n1_aout")


def test_ftgen_output_connects_to_vco_ifn(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        patch_payload = {
            "name": "VCO With FTGEN",
            "description": "ftgen table is routed into vco ifn",
            "schema_version": 1,
            "graph": {
                "nodes": [
                    {
                        "id": "n1",
                        "opcode": "ftgen",
                        "params": {"ifn": 7, "itime": 0, "isize": 8192, "igen": 10, "iarg1": 1},
                        "position": {"x": 40, "y": 60},
                    },
                    {
                        "id": "n2",
                        "opcode": "vco",
                        "params": {"amp": 0.2, "freq": 220, "iwave": 1},
                        "position": {"x": 280, "y": 40},
                    },
                    {"id": "n3", "opcode": "outs", "params": {}, "position": {"x": 520, "y": 40}},
                ],
                "connections": [
                    {"from_node_id": "n1", "from_port_id": "ift", "to_node_id": "n2", "to_port_id": "ifn"},
                    {"from_node_id": "n2", "from_port_id": "asig", "to_node_id": "n3", "to_port_id": "left"},
                    {"from_node_id": "n2", "from_port_id": "asig", "to_node_id": "n3", "to_port_id": "right"},
                ],
                "ui_layout": {},
                "engine_config": {"sr": 48000, "ksmps": 64, "nchnls": 2, "0dbfs": 1.0},
            },
        }

        create_patch = client.post("/api/patches", json=patch_payload)
        assert create_patch.status_code == 201
        patch_id = create_patch.json()["id"]

        create_session = client.post("/api/sessions", json={"patch_id": patch_id})
        assert create_session.status_code == 201
        session_id = create_session.json()["session_id"]

        compile_response = client.post(f"/api/sessions/{session_id}/compile")
        assert compile_response.status_code == 200
        compiled_orc = compile_response.json()["orc"]

        ftgen_line = next(line.strip() for line in orc_code_lines(compiled_orc) if " ftgen " in line)
        assert ftgen_line.endswith("ftgen 7, 0, 8192, 10, 1")

        vco_line = next(line.strip() for line in orc_code_lines(compiled_orc) if " vco " in line)
        assert vco_line.endswith(", 0.5, i_n1_ift_1")


def test_gen_meta_opcode_renders_ftgen_line(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        patch_payload = {
            "name": "GEN Meta Node",
            "description": "GEN meta-opcode compiles to ftgen",
            "schema_version": 1,
            "graph": {
                "nodes": [
                    {
                        "id": "n1",
                        "opcode": "GEN",
                        "params": {},
                        "position": {"x": 40, "y": 60},
                    },
                    {
                        "id": "n2",
                        "opcode": "vco",
                        "params": {"amp": 0.2, "freq": 220, "iwave": 1},
                        "position": {"x": 280, "y": 40},
                    },
                    {"id": "n3", "opcode": "outs", "params": {}, "position": {"x": 520, "y": 40}},
                ],
                "connections": [
                    {"from_node_id": "n1", "from_port_id": "ift", "to_node_id": "n2", "to_port_id": "ifn"},
                    {"from_node_id": "n2", "from_port_id": "asig", "to_node_id": "n3", "to_port_id": "left"},
                    {"from_node_id": "n2", "from_port_id": "asig", "to_node_id": "n3", "to_port_id": "right"},
                ],
                "ui_layout": {
                    "gen_nodes": {
                        "n1": {
                            "mode": "ftgen",
                            "tableNumber": 0,
                            "startTime": 0,
                            "tableSize": 4096,
                            "routineNumber": 10,
                            "normalize": True,
                            "harmonicAmplitudes": [1, 0.5, 0.25],
                        }
                    }
                },
                "engine_config": {"sr": 48000, "ksmps": 64, "nchnls": 2, "0dbfs": 1.0},
            },
        }

        create_patch = client.post("/api/patches", json=patch_payload)
        assert create_patch.status_code == 201
        patch_id = create_patch.json()["id"]

        create_session = client.post("/api/sessions", json={"patch_id": patch_id})
        assert create_session.status_code == 201
        session_id = create_session.json()["session_id"]

        compile_response = client.post(f"/api/sessions/{session_id}/compile")
        assert compile_response.status_code == 200
        compiled_orc = compile_response.json()["orc"]

        gen_line = next(line.strip() for line in orc_code_lines(compiled_orc) if " ftgen " in line)
        assert gen_line.endswith("ftgen 0, 0, 4096, 10, 1, 0.5, 0.25")


def _gen_meta_patch_payload(gen_node_config: dict[str, object]) -> dict[str, object]:
    return {
        "name": "GEN Limit Patch",
        "description": "GEN config validation",
        "schema_version": 1,
        "graph": {
            "nodes": [
                {"id": "g1", "opcode": "GEN", "params": {}, "position": {"x": 40, "y": 60}},
                {"id": "v1", "opcode": "vco", "params": {"amp": 0.2, "freq": 220, "iwave": 1}, "position": {"x": 280, "y": 40}},
                {"id": "o1", "opcode": "outs", "params": {}, "position": {"x": 520, "y": 40}},
            ],
            "connections": [
                {"from_node_id": "g1", "from_port_id": "ift", "to_node_id": "v1", "to_port_id": "ifn"},
                {"from_node_id": "v1", "from_port_id": "asig", "to_node_id": "o1", "to_port_id": "left"},
                {"from_node_id": "v1", "from_port_id": "asig", "to_node_id": "o1", "to_port_id": "right"},
            ],
            "ui_layout": {"gen_nodes": {"g1": gen_node_config}},
            "engine_config": {"sr": 48000, "ksmps": 64, "nchnls": 2, "0dbfs": 1.0},
        },
    }


def _gen10_config(**overrides: object) -> dict[str, object]:
    config: dict[str, object] = {
        "mode": "ftgen",
        "tableNumber": 0,
        "startTime": 0,
        "tableSize": 4096,
        "routineNumber": 10,
        "normalize": True,
        "harmonicAmplitudes": [1],
    }
    config.update(overrides)
    return config


def test_gen_meta_opcode_allows_max_table_size(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        create_patch = client.post(
            "/api/patches",
            json=_gen_meta_patch_payload(_gen10_config(tableSize=MAX_GEN_TABLE_SIZE)),
        )
        assert create_patch.status_code == 201

        create_session = client.post("/api/sessions", json={"patch_id": create_patch.json()["id"]})
        assert create_session.status_code == 201

        compile_response = client.post(f"/api/sessions/{create_session.json()['session_id']}/compile")
        assert compile_response.status_code == 200
        gen_line = next(line.strip() for line in orc_code_lines(compile_response.json()["orc"]) if " ftgen " in line)
        assert gen_line.endswith(f"ftgen 0, 0, {MAX_GEN_TABLE_SIZE}, 10, 1")


@pytest.mark.parametrize(
    ("field_overrides", "expected_text"),
    [
        ({"tableSize": MAX_GEN_TABLE_SIZE + 1}, "GEN tableSize cannot exceed"),
        ({"tableSize": -1}, "GEN tableSize cannot be negative"),
        ({"tableSize": 0}, "GEN tableSize cannot be 0"),
        ({"rawArgs": [0] * (MAX_GEN_ARGUMENT_COUNT + 1)}, "GEN rawArgs cannot exceed"),
        ({"rawArgsText": ",".join(["1"] * (MAX_GEN_ARGUMENT_COUNT + 1))}, "GEN raw argument text cannot exceed"),
        ({"rawArgsText": "x" * (MAX_GEN_RAW_ARG_TOKEN_LENGTH + 1)}, "GEN raw argument tokens cannot exceed"),
    ],
)
def test_patch_create_rejects_oversized_gen_node_config(
    tmp_path: Path,
    field_overrides: dict[str, object],
    expected_text: str,
) -> None:
    with _client(tmp_path) as client:
        response = client.post(
            "/api/patches",
            json=_gen_meta_patch_payload(_gen10_config(**field_overrides)),
        )

    assert response.status_code == 422
    assert expected_text in response.text


def test_gen_audio_asset_upload_persists_file(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        payload = b"RIFFdemoWAVEfmt "
        response = client.post(
            "/api/assets/gen-audio",
            content=payload,
            headers={"X-File-Name": "kick sample.wav", "Content-Type": "audio/wav"},
        )
        assert response.status_code == 201
        body = response.json()
        assert body["original_name"] == "kick_sample.wav"
        assert body["stored_name"].endswith(".wav")
        assert body["size_bytes"] == len(payload)

        stored_path = tmp_path / "gen_audio_assets" / body["stored_name"]
        assert stored_path.exists()
        assert stored_path.read_bytes() == payload


def _post_gen_audio_upload_asgi(
    client: TestClient,
    *,
    headers: dict[str, str],
    receive,
) -> tuple[int, bytes]:
    sent: list[dict[str, object]] = []
    scope = {
        "type": "http",
        "asgi": {"version": "3.0"},
        "http_version": "1.1",
        "method": "POST",
        "scheme": "http",
        "path": "/api/assets/gen-audio",
        "raw_path": b"/api/assets/gen-audio",
        "query_string": b"",
        "root_path": "",
        "headers": [
            (name.lower().encode("ascii"), value.encode("utf-8"))
            for name, value in headers.items()
        ],
        "client": ("testclient", 50000),
        "server": ("testserver", 80),
    }

    async def send(message: dict[str, object]) -> None:
        sent.append(message)

    async def run_request() -> None:
        await client.app(scope, receive, send)

    asyncio.run(run_request())

    status = next(
        int(message["status"])
        for message in sent
        if message["type"] == "http.response.start"
    )
    body = b"".join(
        message.get("body", b"")
        for message in sent
        if message["type"] == "http.response.body"
    )
    return status, body


def _post_bundle_import_asgi(
    client: TestClient,
    *,
    headers: dict[str, str],
    receive,
) -> tuple[int, bytes]:
    sent: list[dict[str, object]] = []
    scope = {
        "type": "http",
        "asgi": {"version": "3.0"},
        "http_version": "1.1",
        "method": "POST",
        "scheme": "http",
        "path": "/api/bundles/import/expand",
        "raw_path": b"/api/bundles/import/expand",
        "query_string": b"",
        "root_path": "",
        "headers": [
            (name.lower().encode("ascii"), value.encode("utf-8"))
            for name, value in headers.items()
        ],
        "client": ("testclient", 50000),
        "server": ("testserver", 80),
    }

    async def send(message: dict[str, object]) -> None:
        sent.append(message)

    async def run_request() -> None:
        await client.app(scope, receive, send)

    asyncio.run(run_request())

    status = next(
        int(message["status"])
        for message in sent
        if message["type"] == "http.response.start"
    )
    body = b"".join(
        message.get("body", b"")
        for message in sent
        if message["type"] == "http.response.body"
    )
    return status, body


def test_gen_audio_asset_upload_rejects_empty_stream(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        response = client.post(
            "/api/assets/gen-audio",
            content=b"",
            headers={"X-File-Name": "empty.wav", "Content-Type": "audio/wav"},
        )

        assert response.status_code == 400
        assert response.json()["detail"] == "Audio upload is empty."
        assert list((tmp_path / "gen_audio_assets").iterdir()) == []


def test_gen_audio_asset_upload_rejects_declared_oversize_before_reading_body(
    tmp_path: Path,
) -> None:
    receive_calls = 0

    async def receive() -> dict[str, object]:
        nonlocal receive_calls
        receive_calls += 1
        raise AssertionError("Oversized upload body should not be read.")

    with _client(tmp_path, gen_audio_asset_max_bytes=5) as client:
        status, body = _post_gen_audio_upload_asgi(
            client,
            headers={
                "X-File-Name": "too-large.wav",
                "Content-Type": "audio/wav",
                "Content-Length": "6",
            },
            receive=receive,
        )

        assert status == 413
        assert b"Audio upload exceeds maximum size (5 bytes)." in body
        assert receive_calls == 0
        assert list((tmp_path / "gen_audio_assets").iterdir()) == []


def test_gen_audio_asset_upload_rejects_stream_oversize_before_later_chunks(
    tmp_path: Path,
) -> None:
    chunks = [b"abc", b"def", b"this chunk must not be read"]
    chunk_index = 0

    async def receive() -> dict[str, object]:
        nonlocal chunk_index
        if chunk_index >= 2:
            raise AssertionError("Upload handler consumed beyond the oversized chunk.")
        body = chunks[chunk_index]
        chunk_index += 1
        return {"type": "http.request", "body": body, "more_body": True}

    with _client(tmp_path, gen_audio_asset_max_bytes=5) as client:
        status, body = _post_gen_audio_upload_asgi(
            client,
            headers={"X-File-Name": "stream.wav", "Content-Type": "audio/wav"},
            receive=receive,
        )

        assert status == 413
        assert b"Audio upload exceeds maximum size (5 bytes)." in body
        assert chunk_index == 2
        assert list((tmp_path / "gen_audio_assets").iterdir()) == []


def test_gen_audio_asset_upload_rejects_repeated_valid_uploads_after_byte_quota(
    tmp_path: Path,
) -> None:
    with _client(tmp_path, gen_audio_assets_max_total_bytes=10) as client:
        first = client.post(
            "/api/assets/gen-audio",
            content=b"abcdef",
            headers={"X-File-Name": "first.wav", "Content-Type": "audio/wav"},
        )
        assert first.status_code == 201

        second = client.post(
            "/api/assets/gen-audio",
            content=b"ghijk",
            headers={"X-File-Name": "second.wav", "Content-Type": "audio/wav"},
        )

        assert second.status_code == 413
        assert "generated audio asset storage quota" in second.text
        stored_files = [path for path in (tmp_path / "gen_audio_assets").iterdir() if not path.name.startswith(".")]
        assert len(stored_files) == 1
        assert stored_files[0].read_bytes() == b"abcdef"


def test_gen_audio_asset_upload_rejects_repeated_valid_uploads_after_count_quota(
    tmp_path: Path,
) -> None:
    with _client(tmp_path, gen_audio_assets_max_count=1) as client:
        first = client.post(
            "/api/assets/gen-audio",
            content=b"abcd",
            headers={"X-File-Name": "first.wav", "Content-Type": "audio/wav"},
        )
        assert first.status_code == 201

        second = client.post(
            "/api/assets/gen-audio",
            content=b"efgh",
            headers={"X-File-Name": "second.wav", "Content-Type": "audio/wav"},
        )

        assert second.status_code == 413
        assert "generated audio asset count quota" in second.text
        assert len(list((tmp_path / "gen_audio_assets").iterdir())) == 1


def test_gen_audio_asset_upload_rejects_declared_quota_overflow_before_reading_body(
    tmp_path: Path,
) -> None:
    asset_dir = tmp_path / "gen_audio_assets"
    asset_dir.mkdir(parents=True, exist_ok=True)
    (asset_dir / "existing.wav").write_bytes(b"abcd")
    receive_calls = 0

    async def receive() -> dict[str, object]:
        nonlocal receive_calls
        receive_calls += 1
        raise AssertionError("Quota-rejected upload body should not be read.")

    with _client(tmp_path, gen_audio_assets_max_total_bytes=5) as client:
        status, body = _post_gen_audio_upload_asgi(
            client,
            headers={
                "X-File-Name": "quota.wav",
                "Content-Type": "audio/wav",
                "Content-Length": "2",
            },
            receive=receive,
        )

        assert status == 413
        assert b"generated audio asset storage quota" in body
        assert receive_calls == 0
        assert sorted(path.name for path in asset_dir.iterdir()) == ["existing.wav"]


def test_patch_bundle_export_uses_zip_when_gen_audio_is_referenced(tmp_path: Path) -> None:
    asset_dir = tmp_path / "gen_audio_assets"
    asset_dir.mkdir(parents=True, exist_ok=True)
    stored_name = "sample.aiff"
    audio_bytes = b"FORMfake"
    (asset_dir / stored_name).write_bytes(audio_bytes)

    payload = {
        "sourcePatchId": "patch-1",
        "name": "Bundled Patch",
        "description": "zip export",
        "schema_version": 1,
        "graph": {
            "nodes": [{"id": "g1", "opcode": "GEN", "params": {}, "position": {"x": 0, "y": 0}}],
            "connections": [],
            "ui_layout": {
                "gen_nodes": {
                    "g1": {
                        "mode": "ftgen",
                        "tableNumber": 5,
                        "startTime": 0,
                        "tableSize": 0,
                        "routineNumber": 1,
                        "normalize": True,
                        "sampleAsset": {
                            "asset_id": "asset-1",
                            "original_name": "demo.aiff",
                            "stored_name": stored_name,
                            "content_type": "audio/aiff",
                            "size_bytes": len(audio_bytes),
                        },
                        "sampleSkipTime": 0,
                        "sampleFormat": 0,
                        "sampleChannel": 0,
                    }
                }
            },
            "engine_config": {"sr": 48000, "ksmps": 64, "nchnls": 2, "0dbfs": 1.0},
        },
    }

    with _client(tmp_path) as client:
        response = client.post("/api/bundles/export/patch", json=payload)
        assert response.status_code == 200
        assert response.headers["x-orchestron-export-format"] == "zip"
        assert response.headers["content-type"].startswith("application/zip")

        with zipfile.ZipFile(BytesIO(response.content), "r") as archive:
            entries = set(archive.namelist())
            assert "instrument.orch.instrument.json" in entries
            assert f"audio/{stored_name}" in entries
            exported_json = json.loads(archive.read("instrument.orch.instrument.json").decode("utf-8"))
            assert exported_json["name"] == "Bundled Patch"
            assert "engine_config" not in exported_json["graph"]
            assert archive.read(f"audio/{stored_name}") == audio_bytes


@pytest.mark.parametrize("legacy", [False, True])
def test_performance_bundle_export_uses_zip_when_patch_definitions_reference_gen_audio(tmp_path: Path, legacy: bool) -> None:
    asset_dir = tmp_path / "gen_audio_assets"
    asset_dir.mkdir(parents=True, exist_ok=True)
    stored_name = "sample.wav"
    audio_bytes = b"RIFFdemoWAVEfmt "
    (asset_dir / stored_name).write_bytes(audio_bytes)

    payload = {
        "format": "orchestron.performance",
        "version": 1,
        "exported_at": "2026-02-23T12:00:00Z",
        "performance": {
            "name": "Bundled Performance",
            "description": "",
            "config": {
                "version": 1,
                "bpm": 120,
                "stepCount": 16,
                "tracks": [],
                "pianoRolls": [],
                "midiControllers": [],
                "instruments": [{"patchId": "patch-1", "patchName": "Patch A", "midiChannel": 1}],
            },
        },
        "patch_definitions": [
            {
                "sourcePatchId": "patch-1",
                "name": "Patch A",
                "description": "",
                "schema_version": 1,
                "graph": {
                    "nodes": [{"id": "g1", "opcode": "GEN", "params": {}, "position": {"x": 0, "y": 0}}],
                    "connections": [],
                    "ui_layout": {
                        "gen_nodes": {
                            "g1": {
                                "mode": "ftgen",
                                "tableNumber": 5,
                                "startTime": 0,
                                "tableSize": 0,
                                "routineNumber": 1,
                                "normalize": True,
                                "sampleAsset": {
                                    "asset_id": "asset-1",
                                    "original_name": "demo.wav",
                                    "stored_name": stored_name,
                                    "content_type": "audio/wav",
                                    "size_bytes": len(audio_bytes),
                                },
                            }
                        }
                    },
                    "engine_config": {"sr": 48000, "ksmps": 64, "nchnls": 2, "0dbfs": 1.0},
                },
            }
        ],
    }

    fixture = json.loads((Path(__file__).parent / "fixtures/performances/device_names.json").read_text())
    payload["performance"]["config"] = fixture["config"]
    payload["performance"]["config"]["sequencer"]["pianoRolls"][0].update(autoChordEnabled=True, autoChordSize=5)
    if legacy:
        for kind, name in fixture["legacyNames"].items():
            payload["performance"]["config"]["sequencer"][kind][0]["name"] = name
    else:
        payload["performance"]["config"]["engineConfig"] = {"sr": 44100, "control_rate": 2205}
    expected_config = migrate_sequencer_timing(migrate_arpeggiators(payload["performance"]["config"]))
    if not legacy:
        expected_config = {**expected_config, "engineConfig": {
            "sr": 44100, "control_rate": 2205, "ksmps": 20, "nchnls": 2, "software_buffer": 128,
            "hardware_buffer": 512, "0dbfs": 1.0,
        }}

    with _client(tmp_path) as client:
        response = client.post("/api/bundles/export/performance", json=payload)
        assert response.status_code == 200
        assert response.headers["x-orchestron-export-format"] == "zip"
        with zipfile.ZipFile(BytesIO(response.content), "r") as archive:
            entries = set(archive.namelist())
            assert "performance.orch.json" in entries
            assert f"audio/{stored_name}" in entries
            exported_json = json.loads(archive.read("performance.orch.json").decode("utf-8"))
            assert exported_json["format"] == "orchestron.performance"
            assert "engine_config" not in exported_json["patch_definitions"][0]["graph"]
            assert exported_json["performance"]["config"] == expected_config
        imported = client.post("/api/bundles/import/expand", content=response.content,
                               headers={"X-File-Name": "names.orch.zip", "Content-Type": "application/zip"})
        assert imported.status_code == 200
        assert imported.json()["performance"]["config"] == expected_config


def test_patch_bundle_export_uses_zip_when_sfload_asset_is_referenced(tmp_path: Path) -> None:
    asset_dir = tmp_path / "gen_audio_assets"
    asset_dir.mkdir(parents=True, exist_ok=True)
    stored_name = "drums.sf2"
    audio_bytes = b"RIFFfakeSF2"
    (asset_dir / stored_name).write_bytes(audio_bytes)

    payload = {
        "sourcePatchId": "patch-1",
        "name": "Bundled sfload Patch",
        "description": "zip export for sfload",
        "schema_version": 1,
        "graph": {
            "nodes": [{"id": "s1", "opcode": "sfload", "params": {}, "position": {"x": 0, "y": 0}}],
            "connections": [],
            "ui_layout": {
                "sfload_nodes": {
                    "s1": {
                        "sampleAsset": {
                            "asset_id": "asset-1",
                            "original_name": "drums.sf2",
                            "stored_name": stored_name,
                            "content_type": "audio/sf2",
                            "size_bytes": len(audio_bytes),
                        },
                        "samplePath": "",
                    }
                }
            },
            "engine_config": {"sr": 48000, "ksmps": 64, "nchnls": 2, "0dbfs": 1.0},
        },
    }

    with _client(tmp_path) as client:
        response = client.post("/api/bundles/export/patch", json=payload)
        assert response.status_code == 200
        assert response.headers["x-orchestron-export-format"] == "zip"
        assert response.headers["content-type"].startswith("application/zip")

        with zipfile.ZipFile(BytesIO(response.content), "r") as archive:
            entries = set(archive.namelist())
            assert "instrument.orch.instrument.json" in entries
            assert f"audio/{stored_name}" in entries
            exported_json = json.loads(archive.read("instrument.orch.instrument.json").decode("utf-8"))
            assert exported_json["name"] == "Bundled sfload Patch"
            assert archive.read(f"audio/{stored_name}") == audio_bytes


def _performance_csd_export_payload(
    *,
    gen_node_config: dict[str, object] | None = None,
    sfload_node_config: dict[str, object] | None = None,
    sfload_params: dict[str, object] | None = None,
) -> dict[str, object]:
    nodes = [
        {"id": "a1", "opcode": "const_a", "params": {"value": 0.1}, "position": {"x": 20, "y": 20}},
        {"id": "o1", "opcode": "outs", "params": {}, "position": {"x": 200, "y": 20}},
    ]
    ui_layout: dict[str, object] = {}
    if gen_node_config is not None:
        nodes.append({"id": "g1", "opcode": "GEN", "params": {}, "position": {"x": 20, "y": 140}})
        ui_layout["gen_nodes"] = {"g1": gen_node_config}
    if sfload_node_config is not None or sfload_params is not None:
        nodes.append(
            {
                "id": "s1",
                "opcode": "sfload",
                "params": sfload_params or {},
                "position": {"x": 20, "y": 260},
            }
        )
        if sfload_node_config is not None:
            ui_layout["sfload_nodes"] = {"s1": sfload_node_config}

    return {
        "performanceExport": {
            "format": "orchestron.performance",
            "version": 1,
            "exported_at": "2026-03-16T12:00:00.000Z",
            "performance": {
                "name": "Offline Export",
                "description": "render bundle",
                "config": {
                    "version": 7,
                    "instruments": [{"patchId": "patch-1", "midiChannel": 1}],
                },
            },
            "patch_definitions": [
                {
                    "sourcePatchId": "patch-1",
                    "name": "Offline Instrument",
                    "description": "includes bundled assets",
                    "schema_version": 1,
                    "graph": {
                        "nodes": nodes,
                        "connections": [
                            {"from_node_id": "a1", "from_port_id": "aout", "to_node_id": "o1", "to_port_id": "left"},
                            {"from_node_id": "a1", "from_port_id": "aout", "to_node_id": "o1", "to_port_id": "right"},
                        ],
                        "ui_layout": ui_layout,
                        "engine_config": {"sr": 44100, "ksmps": 64, "nchnls": 2, "0dbfs": 1.0},
                    },
                }
            ],
        },
        "sequencerConfig": {
            "timing": _sequencer_timing(tempo_bpm=120, steps_per_beat=8),
            "step_count": 8,
            "playback_start_step": 0,
            "playback_end_step": 8,
            "playback_loop": False,
            "tracks": [
                {
                    "track_id": "voice-1",
                    "midi_channel": 1,
                    "timing": _sequencer_timing(tempo_bpm=120, steps_per_beat=4),
                    "length_beats": 1,
                    "velocity": 100,
                    "gate_ratio": 0.8,
                    "sync_to_track_id": None,
                    "active_pad": 0,
                    "queued_pad": None,
                    "pad_loop_enabled": False,
                    "pad_loop_repeat": True,
                    "pad_loop_sequence": [0],
                    "enabled": True,
                    "queued_enabled": None,
                    "pads": [
                        {
                            "pad_index": 0,
                            "length_beats": 1,
                            "steps": [{"note": 60, "hold": False, "velocity": 100}, None, None, None],
                        }
                    ],
                }
            ],
            "controller_tracks": [
                {
                    "track_id": "cc-1",
                    "controller_number": 1,
                    "timing": _sequencer_timing(tempo_bpm=120, steps_per_beat=4),
                    "length_beats": 1,
                    "active_pad": 0,
                    "queued_pad": None,
                    "pad_loop_enabled": False,
                    "pad_loop_repeat": True,
                    "pad_loop_sequence": [0],
                    "enabled": True,
                    "pads": [
                        {
                            "pad_index": 0,
                            "length_beats": 1,
                            "keypoints": [{"position": 0.0, "value": 0}, {"position": 1.0, "value": 127}],
                        }
                    ],
                }
            ],
        },
    }


def _midi_messages_with_absolute_ticks(midi_bytes: bytes):
    midi_file = mido.MidiFile(file=BytesIO(midi_bytes))
    for track in midi_file.tracks:
        absolute_tick = 0
        for message in track:
            absolute_tick += message.time
            yield absolute_tick, message


def test_mixer_midi_native_bundle_preserves_channel_and_assignments(tmp_path):
    payload = _performance_csd_export_payload()["performanceExport"]
    config = payload["performance"]["config"]
    config.update(version=38, audioGraph={"masterId": "$master", "routes": []},
                  instruments=[{"id": "one", "patchId": "patch-1", "midiChannel": 2}],
                  mixer={"midiChannel": 12, "strips": {"$master": {"gainCC": 0}, "one": {"balanceCC": 22}}, "sends": {}})
    with _client(tmp_path) as client:
        result = client.post("/api/bundles/export/performance", json=payload)
        assert result.status_code == 200, result.text
        restored = result.json()["performance"]["config"]
        assert restored["mixer"] == config["mixer"]
        assert restored["version"] == 38
        config["version"] = 37
        result = client.post("/api/performances", json=payload["performance"])
        assert result.status_code == 422
        assert "Mixer MIDI" in result.text


def test_session_mixer_cc_shares_disabled_arp_input(tmp_path):
    from backend.tests.session_parallel_support import create_session
    from backend.app.services.compiler_mixer import channel

    with _client(tmp_path) as client:
        identity = create_session(client)
        base = f"/api/sessions/{identity}"
        arp = {"arpeggiator_id": "arp", "input_channel": 16, "target_channel": 1, "enabled": False}
        assert client.put(base + "/arpeggiators/config", json={"arpeggiators": [arp]}).status_code == 200
        runtime = client.app.state.container.session_service._sessions[identity]
        # Add and remove the mapping while the same router is running.
        for cc in (21, None):
            assert client.put(base + "/mixer", json={"strips": {"$master": {"gainCC": cc}}}).status_code == 200
            assert runtime.midi_router.route_message([0xbf, 21, 0], source="manual")
            runtime.worker.render_blocks(block_count=2, target_sample_rate=48000)
            mixer = runtime.worker.performance_controllers.mixer
            assert (15 * 128 + 21 in mixer.routes) == (cc is not None)
            assert mixer.values[channel("strip", "$master", "gain")] == (0 if cc is not None else 1)


def test_session_mixer_cc_updates_and_clearing(tmp_path):
    from backend.tests.session_parallel_support import create_session

    with _client(tmp_path) as client:
        identity = create_session(client, start=False)
        url = f"/api/sessions/{identity}/mixer"
        initial = client.get(url).json()
        result = client.put(url, json={"midiChannel": 8, "strips": {"$master": {"gainCC": 21}},
                                       "revision": initial["revision"]})
        assert result.status_code == 200, result.text
        state = result.json()
        assert state["mixer"]["midiChannel"] == 8
        assert state["mixer"]["strips"]["$master"]["gainCC"] == 21
        assert client.put(url, json={"midiChannel": 17}).status_code == 422
        assert client.put(url, json={"strips": {"$master": {"gainCC": 120}}}).status_code == 422
        result = client.put(url, json={"strips": {"$master": {"gainCC": None}}, "revision": state["revision"]})
        assert result.status_code == 200, result.text
        assert "gainCC" not in result.json()["mixer"]["strips"]["$master"]
        assert result.json()["mixer"]["midiChannel"] == 8


@pytest.mark.parametrize("event_source", ["midiFile", "score"])
def test_performance_csd_export_uses_offline_mixer_profile(tmp_path: Path, event_source: str, monkeypatch) -> None:
    def unexpected(*_args, **_kwargs):
        pytest.fail("CSD export must not invoke realtime partition compilation")

    monkeypatch.setattr("backend.app.services.compiler_service.CompilerService.compile_realtime_partitions", unexpected)
    monkeypatch.setattr("backend.app.services.compiler_service.CompilerService.analyze_realtime_graph", unexpected)
    monkeypatch.setattr("backend.app.engine.parallel_csound_renderer.PartitionRenderCoordinator.start", unexpected)
    payload = _performance_csd_export_payload()
    payload["eventSource"] = event_source
    config = payload["performanceExport"]["performance"]["config"]
    config.update(version=18, instruments=[{"id": "source", "patchId": "patch-1", "midiChannel": 1}],
                  engineConfig={"sr": 44100, "control_rate": 2205},
                  audioGraph={"routes": [], "masterId": "$master", "insertOwners": {}},
                  mixer={"strips": {"source": {"gainDb": -6.020599913279624}}, "sends": {}})
    with _client(tmp_path) as client:
        response = client.post("/api/bundles/export/performance-csd", json=payload)
    assert response.status_code == 200, response.text
    with zipfile.ZipFile(BytesIO(response.content)) as archive:
        csd = archive.read("Offline_Export/Offline_Export.csd").decode()
        readme = archive.read("Offline_Export/README.txt").decode()
        assert not any(name.endswith(".udo") for name in archive.namelist())
        assert '#include "' not in csd
        assert ("Offline_Export/Offline_Export.mid" in archive.namelist()) == (event_source == "midiFile")
    assert "a_gain = 0.5" in csd
    assert "vcs_mixer_ramp" not in csd and "__vcs_mixer_" not in csd
    assert "sr = 48000" in csd and "ksmps = 1" in csd and "f 0 2.5" in csd
    assert "connect " in csd and "alwayson " in csd
    assert "-d -W -f -o Offline_Export.wav" in csd and "-m0" not in csd
    assert "fixed coefficients" in readme and "csound -m0 Offline_Export.csd" in readme
    assert "suppresses warning-level messages" in readme
    assert ("; Measure 1 | 00:00" in csd) == (event_source == "score")


@pytest.mark.parametrize("event_source", ["midiFile", "score"])
@pytest.mark.parametrize("parallel_output", [False, True])
def test_master_insert_diagnostics_in_validation_and_csd_export(
    tmp_path: Path, event_source: str, parallel_output: bool,
) -> None:
    payload = _performance_csd_export_payload()
    payload["eventSource"] = event_source
    source_patch = _audio_outlet_only_source_patch_payload(name="Source")
    insert_patch = _always_on_effect_with_outlets_patch_payload(name="Insert")
    insert_patch["graph"]["nodes"] = [n for n in insert_patch["graph"]["nodes"] if n["id"] != "outs"]
    insert_patch["graph"]["connections"] = [
        c for c in insert_patch["graph"]["connections"] if c["to_node_id"] != "outs"
    ]
    routes = []
    for side in ("left", "right"):
        routes.extend([
            {"id": f"feed-{side}", "sourceId": "source", "sourcePort": side,
             "targetId": "$master", "targetPort": side, "kind": "main"},
            {"id": f"insert-in-{side}", "sourceId": "$master", "sourcePort": f"$direct.{side}",
             "sourceStage": "raw", "targetId": "first", "targetPort": side, "kind": "insert"},
            {"id": f"chain-{side}", "sourceId": "first", "sourcePort": side,
             "targetId": "last", "targetPort": side, "kind": "insert"},
            {"id": f"insert-out-{side}", "sourceId": "last", "sourcePort": side,
             "targetId": "$master", "targetPort": f"$direct.{side}", "targetStage": "strip", "kind": "insert"},
        ])
        if parallel_output:
            routes.append({"id": f"bypass-{side}", "sourceId": "last", "sourcePort": side,
                           "targetId": "$output", "targetPort": side, "kind": "main"})
    graph = {"masterId": "$master", "insertOwners": {"first": "$master", "last": "$master"}, "routes": routes}
    with _client(tmp_path) as client:
        assignments, definitions = [], []
        for identity, patch, midi_channel in [("source", source_patch, 1), ("first", insert_patch, 0), ("last", insert_patch, 0)]:
            response = client.post("/api/patches", json=patch)
            assert response.status_code == 201, response.text
            patch_id = response.json()["id"]
            assignments.append({"id": identity, "patch_id": patch_id, "midi_channel": midi_channel})
            definitions.append({"sourcePatchId": patch_id, **patch})
        validation = client.post("/api/sessions/validate-instruments", json={
            "instruments": assignments, "audio_graph": graph,
        })
        assert validation.status_code == 200, validation.text
        assert validation.json()["valid"] is True
        expected_instances = {"$master", "last"} if parallel_output else set()
        assert {d["instanceId"] for d in validation.json()["diagnostics"]
                if d["code"] == "parallel_output"} == expected_instances
        exported = payload["performanceExport"]
        exported["patch_definitions"] = definitions
        exported["performance"]["config"].update(
            version=19, audioGraph=graph, mixer={"strips": {}, "sends": {}},
            instruments=[{"id": a["id"], "patchId": a["patch_id"], "midiChannel": a["midi_channel"]}
                         for a in assignments],
        )
        response = client.post("/api/bundles/export/performance-csd", json=payload)
        assert response.status_code == 200, response.text
        with zipfile.ZipFile(BytesIO(response.content)) as archive:
            warnings_file = "Offline_Export/WARNINGS.txt"
            if parallel_output:
                assert "Master: direct and routed output paths are both present." in archive.read(warnings_file).decode()
            else:
                assert warnings_file not in archive.namelist()


@pytest.mark.parametrize("subfolder", [None, False], ids=["default", "beside-csd"])
def test_performance_csd_export_bundle_includes_csd_midi_readme_and_assets(tmp_path: Path, subfolder) -> None:
    asset_dir = tmp_path / "gen_audio_assets"
    asset_dir.mkdir(parents=True, exist_ok=True)
    stored_name = "sample.aiff"
    uploaded_sample_bytes = b"FORMoffline"
    (asset_dir / stored_name).write_bytes(uploaded_sample_bytes)

    soundfont_stored_name = "lead.sf2"
    soundfont_bytes = b"sfbkoffline"
    (asset_dir / soundfont_stored_name).write_bytes(soundfont_bytes)

    payload = _performance_csd_export_payload(
        gen_node_config={
            "mode": "ftgen",
            "tableNumber": 5,
            "startTime": 0,
            "tableSize": 16384,
            "routineNumber": 1,
            "normalize": True,
            "sampleAsset": {
                "asset_id": "asset-1",
                "original_name": "demo.aiff",
                "stored_name": stored_name,
                "content_type": "audio/aiff",
                "size_bytes": len(uploaded_sample_bytes),
            },
            "sampleSkipTime": 0,
            "sampleFormat": 0,
            "sampleChannel": 0,
        },
        sfload_node_config={
            "sampleAsset": {
                "asset_id": "asset-2",
                "original_name": "lead.sf2",
                "stored_name": soundfont_stored_name,
                "content_type": "audio/sf2",
                "size_bytes": len(soundfont_bytes),
            },
            "samplePath": "",
        },
    )

    prefix = "assets/" if subfolder is None else ""
    if subfolder is not None:
        payload["samplesInSubfolder"] = subfolder

    external_secret_path = tmp_path / "outside-secret.sf2"
    external_secret_bytes = b"outside-secret-soundfont"
    external_secret_path.write_bytes(external_secret_bytes)

    with _client(tmp_path) as client:
        response = client.post("/api/bundles/export/performance-csd", json=payload)
        assert response.status_code == 200
        assert response.headers["x-orchestron-export-format"] == "zip"
        assert response.headers["content-type"].startswith("application/zip")

        assert external_secret_bytes not in response.content
        assert str(external_secret_path).encode("utf-8") not in response.content

        with zipfile.ZipFile(BytesIO(response.content), "r") as archive:
            bundle_root = "Offline_Export"
            entries = set(archive.namelist())
            assert f"{bundle_root}/Offline_Export.csd" in entries
            assert f"{bundle_root}/Offline_Export.mid" in entries
            assert f"{bundle_root}/README.txt" in entries
            assert f"{bundle_root}/{prefix}{stored_name}" in entries
            assert f"{bundle_root}/{prefix}{soundfont_stored_name}" in entries
            assert archive.read(f"{bundle_root}/{prefix}{stored_name}") == uploaded_sample_bytes
            assert archive.read(f"{bundle_root}/{prefix}{soundfont_stored_name}") == soundfont_bytes

            csd = archive.read(f"{bundle_root}/Offline_Export.csd").decode("utf-8")
            assert "sr = 48000" in csd
            assert "ksmps = 1" in csd
            assert f'"{prefix}{stored_name}"' in csd
            assert f'"{prefix}{soundfont_stored_name}"' in csd
            assert str(tmp_path) not in csd
            assert "-d -W -f -o Offline_Export.wav -F Offline_Export.mid" in csd
            assert "-F Offline_Export.mid" in csd
            assert "f 0 " in csd

            readme = archive.read(f"{bundle_root}/README.txt").decode("utf-8")
            assert f"change into the bundled '{bundle_root}/' directory" in readme
            assert "csound -d -W -f -o Offline_Export.wav -F Offline_Export.mid Offline_Export.csd" in readme
            assert "32-bit float" in readme
            assert "MIDI Controller lane values" in readme

            midi_bytes = archive.read(f"{bundle_root}/Offline_Export.mid")
            assert midi_bytes.startswith(b"MThd")
            assert b"\xFF\x51\x03" in midi_bytes
            assert b"\x90\x3C\x64" in midi_bytes
            assert b"\xB0\x01" in midi_bytes


def test_performance_csd_score_export_inlines_score_and_rewrites_midi_opcodes(tmp_path: Path) -> None:
    payload = _performance_csd_export_payload()
    payload["eventSource"] = "score"
    graph = payload["performanceExport"]["patch_definitions"][0]["graph"]  # type: ignore[index]
    graph["nodes"].extend(
        [
            {"id": "tuned", "opcode": "cpstmid", "params": {"ifn": 10}},
            {"id": "bend", "opcode": "cpsmidib", "params": {"irange": 2}},
            {"id": "initial", "opcode": "cpsmidib_i", "params": {}},
            {"id": "pitch", "opcode": "cpsmidi", "params": {}, "position": {"x": 20, "y": 120}},
            {"id": "note", "opcode": "notnum", "params": {}, "position": {"x": 20, "y": 180}},
            {"id": "amp", "opcode": "ampmidi", "params": {"iscal": 1, "ifn": 1}, "position": {"x": 20, "y": 240}},
            {"id": "combo", "opcode": "midi_note", "params": {"gain": 0.5}, "position": {"x": 20, "y": 300}},
            {
                "id": "cutoff",
                "opcode": "midictrl",
                "params": {"inum": 1, "imin": 0, "imax": 127},
                "position": {"x": 20, "y": 360},
            },
        ]
    )

    with _client(tmp_path) as client:
        response = client.post("/api/bundles/export/performance-csd", json=payload)
        assert response.status_code == 200

        with zipfile.ZipFile(BytesIO(response.content), "r") as archive:
            entries = set(archive.namelist())
            assert "Offline_Export/Offline_Export.csd" in entries
            assert "Offline_Export/Offline_Export.mid" not in entries
            assert "Offline_Export/WARNINGS.txt" in entries

            csd = archive.read("Offline_Export/Offline_Export.csd").decode("utf-8")
            assert "-d -W -f -o Offline_Export.wav" in csd
            assert "-F Offline_Export.mid" not in csd
            assert "csound -d -W -o Offline_Export.wav" not in csd
            assert "massign" not in csd
            assert csd.count("cpsmidinn(p4)") == 4
            assert " cpstuni p4, 10" in csd
            assert " cpsmidib" not in csd
            assert "tablei(p5 / 128, 1, 1)" in csd
            assert "gk_vcs_score_cc[] init 2048" in csd
            assert "instr 9000" in csd
            assert "gk_vcs_score_cc[1]" in csd
            assert "i_vcs_internal_score_note_p4 = p4" in csd
            assert "i_vcs_internal_score_velocity_p5 = p5" in csd
            assert " cpsmidi\n" not in csd
            assert " ampmidi " not in csd
            assert " midictrl " not in csd
            assert "i 9000 0 " in csd
            assert "i 1 0 0.125 60 100" in csd

            readme = archive.read("Offline_Export/README.txt").decode("utf-8")
            assert "csound -d -W -f -o Offline_Export.wav Offline_Export.csd" in readme
            assert "-F Offline_Export.mid" not in readme
            assert "32-bit float" in readme
            assert "WARNINGS.txt" in readme

            warnings = archive.read("Offline_Export/WARNINGS.txt").decode("utf-8")
            assert "approximates ampmidi node 'amp'" in warnings
            assert "cpsmidib node 'bend' uses the unbent note" in warnings
            assert "cpsmidib_i node 'initial' uses the unbent note" in warnings


@pytest.mark.parametrize("tempo, beats_per_measure, start_step, end_step, headers", [
    (120, 4, 0, 96, ["; Measure 1 | 00:00", "; Measure 2 | 00:02", "; Measure 3 | 00:04"]),
    (80, 3, 0, 72, ["; Measure 1 | 00:00", "; Measure 2 | 00:02", "; Measure 3 | 00:04"]),
    (90, 5, 88, 168, ["; Measure 3 | 00:00", "; Measure 4 | 00:02", "; Measure 5 | 00:06"]),
])
def test_performance_csd_score_export_separates_master_measures(
    tmp_path: Path, tempo, beats_per_measure, start_step, end_step, headers,
) -> None:
    payload = _performance_csd_export_payload()
    payload["eventSource"] = "score"
    config = payload["sequencerConfig"]
    config["timing"].update(tempo_bpm=tempo, meter_numerator=beats_per_measure)
    config.update(playback_start_step=start_step, playback_end_step=end_step)
    # Local meter and speed must not determine the master measure annotations.
    config["tracks"][0]["timing"].update(meter_numerator=7, meter_denominator=8, beat_unit="meter",
                                          beat_rate_numerator=3, beat_rate_denominator=2)
    with _client(tmp_path) as client:
        response = client.post("/api/bundles/export/performance-csd", json=payload)
    assert response.status_code == 200, response.text
    with zipfile.ZipFile(BytesIO(response.content)) as archive:
        csd = archive.read("Offline_Export/Offline_Export.csd").decode()
    score = csd.split("<CsScore>\n", 1)[1].split("</CsScore>", 1)[0]
    assert [line for line in score.splitlines() if line.startswith("; Measure")] == headers
    event_times = []
    current_measure = None
    start_seconds = start_step / 8 * 60 / tempo
    for line in score.splitlines():
        if line.startswith("; Measure"):
            assert f"\n\n{line}\ni " in score
            current_measure = int(line.split()[2])
        elif line.startswith("i "):
            time = float(line.split()[2])
            event_times.append(time)
            assert current_measure == int((start_seconds + time + 0.5 / 48000) / (beats_per_measure * 60 / tempo)) + 1
    assert event_times == sorted(event_times)
    assert "i 1 " in score and "i 9000 " in score


def test_performance_csd_midi_export_seeds_enabled_midi_controller_values(tmp_path: Path) -> None:
    payload = _performance_csd_export_payload()
    payload["performanceExport"]["performance"]["config"]["sequencer"] = {
        "pianoRolls": [{"midiChannel": 4, "enabled": True}]
    }
    payload["midiControllers"] = [
        {"controllerNumber": 10, "value": 91, "enabled": True},
        {"controllerNumber": 11, "value": 37, "enabled": True},
        {"controllerNumber": 12, "value": 99, "enabled": False},
    ]
    performance = payload["performanceExport"]["performance"]  # type: ignore[index]
    performance["config"]["instruments"] = [  # type: ignore[index]
        {"patchId": "patch-1", "midiChannel": 1},
        {"patchId": "patch-1", "midiChannel": 4},
    ]

    with _client(tmp_path) as client:
        response = client.post("/api/bundles/export/performance-csd", json=payload)
        assert response.status_code == 200

        with zipfile.ZipFile(BytesIO(response.content), "r") as archive:
            midi_bytes = archive.read("Offline_Export/Offline_Export.mid")

    tick_zero_messages = [
        message
        for tick, message in _midi_messages_with_absolute_ticks(midi_bytes)
        if tick == 0 and not getattr(message, "is_meta", False)
    ]
    seeded_controllers = [
        (message.channel, message.control, message.value)
        for message in tick_zero_messages
        if message.type == "control_change"
    ]
    first_note_on_index = next(
        index
        for index, message in enumerate(tick_zero_messages)
        if message.type == "note_on" and message.velocity > 0
    )
    last_seeded_controller_index = max(
        index
        for index, message in enumerate(tick_zero_messages)
        if message.type == "control_change" and message.control in {10, 11}
    )

    assert seeded_controllers[:32] == [
        (channel, controller, value)
        for controller, value in [(10, 91), (11, 37)]
        for channel in range(16)
    ]
    assert (0, 12, 99) not in seeded_controllers
    assert (3, 12, 99) not in seeded_controllers
    assert last_seeded_controller_index < first_note_on_index


def test_performance_csd_score_export_seeds_enabled_midi_controller_values(tmp_path: Path) -> None:
    payload = _performance_csd_export_payload()
    payload["performanceExport"]["performance"]["config"]["sequencer"] = {
        "pianoRolls": [{"midiChannel": 4, "enabled": True}]
    }
    payload["eventSource"] = "score"
    payload["midiControllers"] = [
        {"controllerNumber": 10, "value": 91, "enabled": True},
        {"controllerNumber": 11, "value": 37, "enabled": True},
        {"controllerNumber": 12, "value": 99, "enabled": False},
    ]
    performance = payload["performanceExport"]["performance"]  # type: ignore[index]
    performance["config"]["instruments"] = [  # type: ignore[index]
        {"patchId": "patch-1", "midiChannel": 1},
        {"patchId": "patch-1", "midiChannel": 4},
    ]
    graph = payload["performanceExport"]["patch_definitions"][0]["graph"]  # type: ignore[index]
    graph["nodes"].extend(  # type: ignore[index]
        [
            {
                "id": "cutoff",
                "opcode": "midictrl",
                "params": {"inum": 10, "imin": 100, "imax": 8000},
                "position": {"x": 20, "y": 120},
            },
            {
                "id": "resonance",
                "opcode": "midictrl",
                "params": {"inum": 11, "imin": 0, "imax": 1},
                "position": {"x": 20, "y": 180},
            },
        ]
    )

    with _client(tmp_path) as client:
        response = client.post("/api/bundles/export/performance-csd", json=payload)
        assert response.status_code == 200

        with zipfile.ZipFile(BytesIO(response.content), "r") as archive:
            csd = archive.read("Offline_Export/Offline_Export.csd").decode("utf-8")
            readme = archive.read("Offline_Export/README.txt").decode("utf-8")

    assert "i 9000 0 0.000021 10 91" in csd
    assert "i 9000 0 0.000021 11 37" in csd
    assert "i 9000 0 0.000021 394 91" in csd
    assert "i 9000 0 0.000021 395 37" in csd
    assert "i 9000 0 0.000021 12 99" not in csd
    assert "i 9000 0 0.000021 396 99" not in csd
    for channel in range(16):
        assert f"gk_vcs_score_cc[{channel * 128 + 10}] init 91" in csd
        assert f"i 9000 0 0.000021 {channel * 128 + 11} 37" in csd
    assert "gk_vcs_score_cc[10] init 91" in csd
    assert "gk_vcs_score_cc[11] init 37" in csd
    assert "gk_vcs_score_cc[394] init 91" in csd
    assert "gk_vcs_score_cc[395] init 37" in csd
    assert "gk_vcs_score_cc[12] init 99" not in csd
    assert "gk_vcs_score_cc[396] init 99" not in csd
    assert "gk_vcs_score_cc[10]" in csd
    assert "gk_vcs_score_cc[11]" in csd
    assert " midictrl " not in csd
    assert csd.index("i 9000 0 0.000021 10 91") < csd.index("i 1 0 0.125 60 100")
    assert "MIDI Controller lane values" in readme


def test_performance_csd_export_runs_always_on_effect_for_score_duration(tmp_path: Path) -> None:
    source_payload = _audio_source_patch_payload(name="Export Source")
    effect_payload = _always_on_effect_patch_payload(name="Export Effect")
    base_sequencer_config = _performance_csd_export_payload()["sequencerConfig"]
    payload = {
        "performanceExport": {
            "format": "orchestron.performance",
            "version": 1,
            "exported_at": "2026-03-16T12:00:00.000Z",
            "performance": {
                "name": "Effect Export",
                "description": "routes through always-on effect",
                "config": {
                    "version": 10,
                    "instruments": [
                        {"id": "src", "patchId": "patch-source", "midiChannel": 1},
                        {
                            "id": "fx",
                            "patchId": "patch-fx",
                            "midiChannel": 0,
                            "effectRoutes": [{"sourceId": "src", "channel": "right"}],
                        },
                    ],
                },
            },
            "patch_definitions": [
                {
                    "sourcePatchId": "patch-source",
                    "name": "Export Source",
                    "description": "",
                    "schema_version": 1,
                    "graph": source_payload["graph"],
                },
                {
                    "sourcePatchId": "patch-fx",
                    "name": "Export Effect",
                    "description": "",
                    "alwaysOn": True,
                    "schema_version": 1,
                    "graph": effect_payload["graph"],
                },
            ],
        },
        "sequencerConfig": base_sequencer_config,
    }

    with _client(tmp_path) as client:
        response = client.post("/api/bundles/export/performance-csd", json=payload)
        assert response.status_code == 200

        with zipfile.ZipFile(BytesIO(response.content), "r") as archive:
            csd = archive.read("Effect_Export/Effect_Export.csd").decode("utf-8")
            assert 'massign 1, "vcs_instr_1"' in csd
            assert 'connect "vcs_instr_1", "right", "vcs_instr_2", "right"' in csd
            assert 'connect "vcs_instr_1", "left", "vcs_instr_2", "left"' not in csd
            assert 'alwayson "vcs_instr_2"' in csd
            assert "f 0 2.5" in csd


def test_performance_csd_score_export_calls_routed_instruments_by_number(tmp_path: Path) -> None:
    source_payload = _audio_source_patch_payload(name="Export Source")
    effect_payload = _always_on_effect_patch_payload(name="Export Effect")
    base_sequencer_config = _performance_csd_export_payload()["sequencerConfig"]
    payload = {
        "eventSource": "score",
        "performanceExport": {
            "format": "orchestron.performance",
            "version": 1,
            "exported_at": "2026-03-16T12:00:00.000Z",
            "performance": {
                "name": "Effect Score Export",
                "description": "routes score notes through always-on effect",
                "config": {
                    "version": 10,
                    "instruments": [
                        {"id": "src", "patchId": "patch-source", "midiChannel": 1},
                        {
                            "id": "fx",
                            "patchId": "patch-fx",
                            "midiChannel": 0,
                            "effectRoutes": [{"sourceId": "src", "channel": "right"}],
                        },
                    ],
                },
            },
            "patch_definitions": [
                {
                    "sourcePatchId": "patch-source",
                    "name": "Export Source",
                    "description": "",
                    "schema_version": 1,
                    "graph": source_payload["graph"],
                },
                {
                    "sourcePatchId": "patch-fx",
                    "name": "Export Effect",
                    "description": "",
                    "alwaysOn": True,
                    "schema_version": 1,
                    "graph": effect_payload["graph"],
                },
            ],
        },
        "sequencerConfig": base_sequencer_config,
    }

    with _client(tmp_path) as client:
        response = client.post("/api/bundles/export/performance-csd", json=payload)
        assert response.status_code == 200

        with zipfile.ZipFile(BytesIO(response.content), "r") as archive:
            csd = archive.read("Effect_Score_Export/Effect_Score_Export.csd").decode("utf-8")
            assert 'instr "vcs_instr_1"' not in csd
            assert "instr vcs_instr_1" in csd
            assert 'connect "vcs_instr_1", "right", "vcs_instr_2", "right"' in csd
            assert 'alwayson "vcs_instr_2"' in csd
            assert "i_vcs_internal_score_note_p4 = p4" in csd
            assert "i_vcs_internal_score_velocity_p5 = p5" in csd
            assert "\ni 1 0 0.125 60 100\n" in csd
            assert '\ni "vcs_instr_1" ' not in csd
            assert "f 0 2.5" in csd


@pytest.mark.parametrize("event_source", ["midiFile", "score"])
def test_performance_csd_export_rejects_always_on_effect_route_loop(tmp_path: Path, event_source: str) -> None:
    effect_a_payload = _always_on_effect_with_outlets_patch_payload(name="Export Effect A")
    effect_b_payload = _always_on_effect_with_outlets_patch_payload(name="Export Effect B")
    payload = {
        "performanceExport": {
            "format": "orchestron.performance",
            "version": 1,
            "exported_at": "2026-03-16T12:00:00.000Z",
            "performance": {
                "name": "Cyclic Effect Export",
                "description": "contains an invalid feedback route",
                "config": {
                    "version": 10,
                    "instruments": [
                        {
                            "id": "fx-a",
                            "patchId": "patch-fx-a",
                            "midiChannel": 0,
                            "effectRoutes": [{"sourceId": "fx-b", "channel": "left"}],
                        },
                        {
                            "id": "fx-b",
                            "patchId": "patch-fx-b",
                            "midiChannel": 0,
                            "effectRoutes": [{"sourceId": "fx-a", "channel": "left"}],
                        },
                    ],
                },
            },
            "patch_definitions": [
                {
                    "sourcePatchId": "patch-fx-a",
                    "name": "Export Effect A",
                    "description": "",
                    "alwaysOn": True,
                    "schema_version": 1,
                    "graph": effect_a_payload["graph"],
                },
                {
                    "sourcePatchId": "patch-fx-b",
                    "name": "Export Effect B",
                    "description": "",
                    "alwaysOn": True,
                    "schema_version": 1,
                    "graph": effect_b_payload["graph"],
                },
            ],
        },
        "sequencerConfig": _performance_csd_export_payload()["sequencerConfig"],
    }

    payload["eventSource"] = event_source
    with _client(tmp_path) as client:
        response = client.post("/api/bundles/export/performance-csd", json=payload)
        assert response.status_code == 422
        diagnostics = response.json()["detail"]["diagnostics"]
        assert "Effect routing would create an audio feedback loop." in diagnostics

        feedback, = response.json()["detail"]["audioDiagnostics"]
        assert feedback["instanceIds"] == ["fx-a", "fx-b"]
        assert len(feedback["routingPath"]) == 2
        assert "Export Effect A" in diagnostics[1]
        assert "Export Effect B" in diagnostics[1]
        assert all(step["source"]["ports"] == ["left"] for step in feedback["routingPath"])


def test_performance_csd_export_rejects_unknown_singer_audio_format(tmp_path: Path) -> None:
    payload = _performance_csd_export_payload()
    payload["singerAudioFormat"] = "aac"
    with _client(tmp_path) as client:
        response = client.post("/api/bundles/export/performance-csd", json=payload)
        assert response.status_code == 422
        assert "singerAudioFormat" in response.text


def test_performance_csd_export_rejects_empty_midi_performance(tmp_path: Path) -> None:
    payload = _performance_csd_export_payload()
    payload["sequencerConfig"]["tracks"][0]["enabled"] = False
    payload["sequencerConfig"]["controller_tracks"][0]["enabled"] = False

    with _client(tmp_path) as client:
        response = client.post("/api/bundles/export/performance-csd", json=payload)

    assert response.status_code == 400
    assert "generated no MIDI note-on events" in response.text


def test_performance_csd_export_rejects_template_patch_definition(tmp_path: Path) -> None:
    payload = _performance_csd_export_payload()
    definition = payload["performanceExport"]["patch_definitions"][0]  # type: ignore[index]
    definition["isTemplate"] = True

    with _client(tmp_path) as client:
        response = client.post("/api/bundles/export/performance-csd", json=payload)

    assert response.status_code == 400
    assert "template" in response.text


@pytest.mark.parametrize(
    ("field_name", "malicious_value"),
    [
        ("sourcePatchId", "patch-1\ninstr 99"),
        ("name", "Offline Instrument\ninstr 99"),
        ("node_id", "a1\ninstr 99"),
    ],
)
def test_performance_csd_export_request_rejects_control_characters_in_orc_metadata(
    field_name: str,
    malicious_value: str,
) -> None:
    payload = _performance_csd_export_payload()
    definition = payload["performanceExport"]["patch_definitions"][0]  # type: ignore[index]
    if field_name == "node_id":
        graph = definition["graph"]
        graph["nodes"][0]["id"] = malicious_value
        graph["connections"][0]["from_node_id"] = malicious_value
        graph["connections"][1]["from_node_id"] = malicious_value
    else:
        definition[field_name] = malicious_value

    with pytest.raises(ValidationError, match="control characters"):
        PerformanceCsdExportRequest.model_validate(payload)


def test_performance_csd_export_rejects_huge_playback_range_before_export_work(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def fail_if_export_starts(*_args: object, **_kwargs: object) -> bytes:
        raise AssertionError("performance CSD export work should not start for oversized playback range")

    monkeypatch.setattr(PerformanceExportService, "build_performance_csd_archive", fail_if_export_starts)
    payload = _performance_csd_export_payload()
    payload["sequencerConfig"]["playback_end_step"] = OFFLINE_CSD_EXPORT_MAX_PLAYBACK_STEPS + 1

    with _client(tmp_path) as client:
        response = client.post("/api/bundles/export/performance-csd", json=payload)

    assert response.status_code == 422
    assert "playback range exceeds" in response.text


def test_performance_csd_export_rejects_event_count_before_export_work(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def fail_if_export_starts(*_args: object, **_kwargs: object) -> bytes:
        raise AssertionError("performance CSD export work should not start for oversized MIDI event count")

    monkeypatch.setattr(PerformanceExportService, "build_performance_csd_archive", fail_if_export_starts)
    payload = _performance_csd_export_payload()
    note_burst = list(range(16))
    base_track = payload["sequencerConfig"]["tracks"][0]
    payload["sequencerConfig"]["playback_end_step"] = 1024
    payload["sequencerConfig"]["tracks"] = [
        {
            **base_track,
            "track_id": f"voice-{index}",
            "midi_channel": (index % 16) + 1,
            "pads": [
                {
                    "pad_index": 0,
                    "length_beats": 1,
                    "steps": [{"note": note_burst, "hold": False, "velocity": 100}],
                }
            ],
        }
        for index in range(128)
    ]
    assert 1024 * 128 * len(note_burst) * 2 > OFFLINE_CSD_EXPORT_MAX_MIDI_EVENTS

    with _client(tmp_path) as client:
        response = client.post("/api/bundles/export/performance-csd", json=payload)

    assert response.status_code == 422
    assert "too many MIDI events" in response.text


def test_performance_csd_export_event_budget_is_arrangement_aware_for_finite_pad_loops() -> None:
    payload = _performance_csd_export_payload()
    payload["performanceExport"]["performance"]["config"]["instruments"] = [  # type: ignore[index]
        {"patchId": "patch-1", "midiChannel": channel}
        for channel in range(1, 8)
    ]
    sequencer_config = payload["sequencerConfig"]  # type: ignore[index]
    sequencer_config["timing"] = _sequencer_timing(tempo_bpm=147, steps_per_beat=8)  # type: ignore[index]
    sequencer_config["step_count"] = 8  # type: ignore[index]
    sequencer_config["playback_start_step"] = 0  # type: ignore[index]
    sequencer_config["playback_end_step"] = 4096  # type: ignore[index]
    finite_pad_loop = [0] * 64
    track_timing = _sequencer_timing(tempo_bpm=147, steps_per_beat=4)

    sequencer_config["tracks"] = [  # type: ignore[index]
        {
            "track_id": "voice-1",
            "midi_channel": 6,
            "timing": track_timing,
            "length_beats": 8,
            "velocity": 100,
            "gate_ratio": 0.8,
            "sync_to_track_id": None,
            "active_pad": 0,
            "queued_pad": None,
            "pad_loop_enabled": True,
            "pad_loop_repeat": False,
            "pad_loop_sequence": finite_pad_loop,
            "enabled": True,
            "queued_enabled": None,
            "pads": [
                {
                    "pad_index": 0,
                    "length_beats": 8,
                    "steps": [{"note": 60, "hold": False, "velocity": 100}],
                }
            ],
        }
    ]
    sequencer_config["controller_tracks"] = [  # type: ignore[index]
        {
            "track_id": f"cc-{index}",
            "controller_number": controller_number,
            "timing": track_timing,
            "length_beats": 8,
            "active_pad": 0,
            "queued_pad": None,
            "pad_loop_enabled": True,
            "pad_loop_repeat": False,
            "pad_loop_sequence": finite_pad_loop,
            "enabled": True,
            "pads": [
                {
                    "pad_index": 0,
                    "length_beats": 8,
                    "keypoints": [{"position": 0.0, "value": 64}, {"position": 1.0, "value": 64}],
                }
            ],
        }
        for index, controller_number in enumerate((10, 11, 74), start=1)
    ]
    sequencer_config["arpeggiators"] = [  # type: ignore[index]
        {
            "arpeggiator_id": "arp-1",
            "enabled": True,
            "input_channel": 6,
            "target_channel": 4,
            "rate": "1/16",
            "gate_ratio": 0.72,
            "swing": 0.0,
            "octaves": 2,
            "pattern": "up_down",
            "latch": False,
            "velocity_mode": "input",
            "fixed_velocity": 100,
            "accent_cycle": [],
            "probability": 1.0,
            "repeats": 1,
            "humanize_ms": 0.0,
            "humanize_velocity": 0,
            "transpose": 0,
            "scale_quantize": False,
            "scale_root": "C",
            "scale_type": "minor",
            "mode": "aeolian",
            "restart_mode": "first_note",
        }
    ]

    old_worst_case_estimate = (
        4096 * 1 * 2
        + 4096 * 3 * 15 * 7
        + 4096 * 16 * 4 * 2
    )
    assert old_worst_case_estimate > OFFLINE_CSD_EXPORT_MAX_MIDI_EVENTS

    request = PerformanceCsdExportRequest.model_validate(payload)

    assert request.sequencer_config.playback_end_step == 4096


def test_performance_csd_export_event_budget_excludes_consumed_arpeggiator_input_notes() -> None:
    payload = _performance_csd_export_payload()
    payload["performanceExport"]["performance"]["config"]["instruments"] = [  # type: ignore[index]
        {"patchId": "patch-1", "midiChannel": 5},
        {"patchId": "patch-1", "midiChannel": 6},
    ]
    sequencer_config = payload["sequencerConfig"]  # type: ignore[index]
    sequencer_config["timing"] = _sequencer_timing(tempo_bpm=147, steps_per_beat=8)  # type: ignore[index]
    sequencer_config["playback_start_step"] = 0  # type: ignore[index]
    sequencer_config["playback_end_step"] = 4096  # type: ignore[index]
    input_note_burst = list(range(48, 64))
    track_timing = _sequencer_timing(tempo_bpm=147, steps_per_beat=4)
    arp_input_track = {
        "midi_channel": 6,
        "timing": track_timing,
        "length_beats": 1,
        "velocity": 100,
        "gate_ratio": 0.8,
        "sync_to_track_id": None,
        "active_pad": 0,
        "queued_pad": None,
        "pad_loop_enabled": False,
        "pad_loop_repeat": True,
        "pad_loop_sequence": [0],
        "enabled": True,
        "queued_enabled": None,
        "pads": [
            {
                "pad_index": 0,
                "length_beats": 1,
                "steps": [{"note": input_note_burst, "hold": False, "velocity": 100}],
            }
        ],
    }
    sequencer_config["tracks"] = [  # type: ignore[index]
        {**arp_input_track, "track_id": f"arp-input-{index}"}
        for index in range(4)
    ]
    sequencer_config["controller_tracks"] = [  # type: ignore[index]
        {
            "track_id": "cc-arp-input",
            "controller_number": 74,
            "timing": track_timing,
            "length_beats": 1,
            "active_pad": 0,
            "queued_pad": None,
            "pad_loop_enabled": False,
            "pad_loop_repeat": True,
            "pad_loop_sequence": [0],
            "enabled": True,
            "target_channels": [6],
            "pads": [
                {
                    "pad_index": 0,
                    "length_beats": 1,
                    "keypoints": [{"position": 0.0, "value": 0}, {"position": 0.5, "value": 127}],
                }
            ],
        }
    ]
    sequencer_config["arpeggiators"] = [  # type: ignore[index]
        {
            "arpeggiator_id": "arp-1",
            "enabled": True,
            "input_channel": 6,
            "target_channel": 5,
            "rate": "1/1",
            "gate_ratio": 0.72,
            "swing": 0.0,
            "octaves": 1,
            "pattern": "up",
            "latch": False,
            "velocity_mode": "input",
            "fixed_velocity": 100,
            "accent_cycle": [],
            "probability": 1.0,
            "repeats": 1,
            "humanize_ms": 0.0,
            "humanize_velocity": 0,
            "transpose": 0,
            "scale_quantize": False,
            "scale_root": "C",
            "scale_type": "minor",
            "mode": "aeolian",
            "restart_mode": "first_note",
        }
    ]

    consumed_input_note_events = 4 * 4096 * len(input_note_burst) * 2
    assert consumed_input_note_events > OFFLINE_CSD_EXPORT_MAX_MIDI_EVENTS

    request = PerformanceCsdExportRequest.model_validate(payload)

    assert request.sequencer_config.arpeggiators[0].input_channel == 6


def test_performance_csd_export_rejects_oversized_step_note_list_before_export_work(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def fail_if_export_starts(*_args: object, **_kwargs: object) -> bytes:
        raise AssertionError("performance CSD export work should not start for oversized step note list")

    monkeypatch.setattr(PerformanceExportService, "build_performance_csd_archive", fail_if_export_starts)
    payload = _performance_csd_export_payload()
    payload["sequencerConfig"]["tracks"][0]["pads"][0]["steps"] = [
        {"note": list(range(17)), "hold": False, "velocity": 100}
    ]

    with _client(tmp_path) as client:
        response = client.post("/api/bundles/export/performance-csd", json=payload)

    assert response.status_code == 422
    assert "step note lists cannot exceed" in response.text


def test_performance_csd_export_rejects_looping_playback_before_export_work(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def fail_if_export_starts(*_args: object, **_kwargs: object) -> bytes:
        raise AssertionError("performance CSD export work should not start for looping playback")

    monkeypatch.setattr(PerformanceExportService, "build_performance_csd_archive", fail_if_export_starts)
    payload = _performance_csd_export_payload()
    payload["sequencerConfig"]["playback_loop"] = True

    with _client(tmp_path) as client:
        response = client.post("/api/bundles/export/performance-csd", json=payload)

    assert response.status_code == 422
    assert "does not support looping playback" in response.text


def _archived_midi(tmp_path: Path, request: PerformanceCsdExportRequest) -> bytes:
    from backend.app.services.compiler_service import CompilerService
    from backend.app.services.opcode_service import OpcodeService

    assets = GenAssetService(tmp_path)
    exporter = PerformanceExportService(CompilerService(OpcodeService("/icons"), assets), assets)
    with zipfile.ZipFile(BytesIO(exporter.build_performance_csd_archive(request))) as archive:
        return archive.read("Offline_Export/Offline_Export.mid")


def test_performance_csd_export_midi_generation_enforces_event_budget(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path,
) -> None:
    request = PerformanceCsdExportRequest.model_validate(_performance_csd_export_payload())
    monkeypatch.setattr(performance_export_service, "OFFLINE_CSD_EXPORT_MAX_MIDI_EVENTS", 1)

    with pytest.raises(OfflineMidiExportBudgetExceededError, match="too many MIDI events"):
        _archived_midi(tmp_path, request)


def test_performance_csd_export_midi_generation_uses_offline_clock_for_event_ticks(tmp_path: Path) -> None:
    request = PerformanceCsdExportRequest.model_validate(_performance_csd_export_payload())

    midi_bytes = _archived_midi(tmp_path, request)
    note_events = [
        (tick, message.type, message.channel, message.note, message.velocity)
        for tick, message in _midi_messages_with_absolute_ticks(midi_bytes)
        if message.type in {"note_on", "note_off"} and message.channel == 0 and message.note == 60
    ]

    assert note_events[:2] == [
        (0, "note_on", 0, 60, 100),
        (120, "note_off", 0, 60, 0),
    ]


def test_performance_csd_export_midi_generation_includes_arpeggiator_output_notes(tmp_path: Path) -> None:
    payload = _performance_csd_export_payload()
    payload["performanceExport"]["performance"]["config"]["instruments"][0]["midiChannel"] = 5
    sequencer_config = payload["sequencerConfig"]  # type: ignore[index]
    sequencer_config["playback_end_step"] = 16  # type: ignore[index]
    sequencer_config["controller_tracks"] = []  # type: ignore[index]
    sequencer_config["tracks"] = [  # type: ignore[index]
        {
            "track_id": "arp-input",
            "midi_channel": 6,
            "timing": _sequencer_timing(tempo_bpm=120, steps_per_beat=4),
            "length_beats": 1,
            "velocity": 100,
            "gate_ratio": 0.8,
            "sync_to_track_id": None,
            "active_pad": 0,
            "queued_pad": None,
            "pad_loop_enabled": False,
            "pad_loop_repeat": True,
            "pad_loop_sequence": [0],
            "enabled": True,
            "queued_enabled": None,
            "pads": [
                {
                    "pad_index": 0,
                    "length_beats": 1,
                    "steps": [
                        {"note": 64, "hold": True, "velocity": 100},
                        {"note": None, "hold": True, "velocity": 100},
                        {"note": None, "hold": True, "velocity": 100},
                        {"note": None, "hold": False, "velocity": 100},
                    ],
                }
            ],
        }
    ]
    sequencer_config["arpeggiators"] = [  # type: ignore[index]
        {
            "arpeggiator_id": "arp-1",
            "enabled": True,
            "input_channel": 6,
            "target_channel": 5,
            "rate": "1/16",
            "gate_ratio": 0.5,
            "swing": 0.0,
            "octaves": 1,
            "pattern": "up",
            "latch": False,
            "velocity_mode": "input",
            "fixed_velocity": 100,
            "accent_cycle": [],
            "probability": 1.0,
            "repeats": 1,
            "humanize_ms": 0.0,
            "humanize_velocity": 0,
            "transpose": 0,
            "scale_quantize": False,
            "scale_root": "C",
            "scale_type": "minor",
            "mode": "aeolian",
            "restart_mode": "first_note",
        }
    ]
    request = PerformanceCsdExportRequest.model_validate(payload)

    midi_bytes = _archived_midi(tmp_path, request)
    note_on_events = [
        (tick, message.channel, message.note, message.velocity)
        for tick, message in _midi_messages_with_absolute_ticks(midi_bytes)
        if message.type == "note_on" and message.velocity > 0
    ]

    assert any(channel == 4 and note == 64 and velocity == 100 for _tick, channel, note, velocity in note_on_events)
    assert not any(channel == 5 and note == 64 for _tick, channel, note, _velocity in note_on_events)


def test_performance_csd_export_midi_generation_enforces_wall_clock_timeout(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path,
) -> None:
    request = PerformanceCsdExportRequest.model_validate(_performance_csd_export_payload())
    timer_values = iter([0.0, 10.0])
    monkeypatch.setattr(performance_export_service, "_monotonic_seconds", lambda: next(timer_values))

    with pytest.raises(OfflineMidiExportTimeoutError, match="exceeded"):
        _archived_midi(tmp_path, request)


@pytest.mark.parametrize(
    ("node_kind", "sample_path"),
    [
        ("gen", "absolute"),
        ("gen", "../secret.wav"),
        ("gen_named", "absolute"),
        ("gen_named", "../secret.wav"),
        ("sfload", "absolute"),
        ("sfload", "../secret.sf2"),
    ],
)
def test_performance_csd_export_rejects_raw_sample_paths(
    tmp_path: Path,
    node_kind: str,
    sample_path: str,
) -> None:
    secret_path = tmp_path / "outside-secret.bin"
    secret_bytes = b"raw-sample-path-secret"
    secret_path.write_bytes(secret_bytes)
    resolved_sample_path = str(secret_path) if sample_path == "absolute" else sample_path

    gen_node_config = None
    sfload_node_config = None
    expected_message = "samplePath. Upload"
    if node_kind in {"gen", "gen_named"}:
        gen_node_config = {
            "mode": "ftgen",
            "tableNumber": 5,
            "startTime": 0,
            "tableSize": 16384,
            "routineNumber": 1,
            "normalize": True,
            "sampleAsset": None,
            "samplePath": resolved_sample_path,
            "sampleSkipTime": 0,
            "sampleFormat": 0,
            "sampleChannel": 0,
        }
    else:
        sfload_node_config = {"sampleAsset": None, "samplePath": resolved_sample_path}

    payload = _performance_csd_export_payload(
        gen_node_config=gen_node_config,
        sfload_node_config=sfload_node_config,
    )

    with _client(tmp_path) as client:
        response = client.post("/api/bundles/export/performance-csd", json=payload)

    assert response.status_code == 400
    assert expected_message in response.text
    assert secret_bytes not in response.content
    assert str(secret_path).encode("utf-8") not in response.content


def test_performance_csd_export_rejects_sfload_legacy_filename_param(tmp_path: Path) -> None:
    secret_path = tmp_path / "legacy-secret.sf2"
    secret_bytes = b"legacy-filename-secret"
    secret_path.write_bytes(secret_bytes)
    payload = _performance_csd_export_payload(sfload_params={"filename": str(secret_path)})

    with _client(tmp_path) as client:
        response = client.post("/api/bundles/export/performance-csd", json=payload)

    assert response.status_code == 400
    assert "raw filename parameter" in response.text
    assert secret_bytes not in response.content
    assert str(secret_path).encode("utf-8") not in response.content


def test_performance_csd_export_rejects_stored_asset_symlink_escape(tmp_path: Path) -> None:
    asset_dir = tmp_path / "gen_audio_assets"
    asset_dir.mkdir(parents=True, exist_ok=True)
    secret_path = tmp_path / "outside-secret.wav"
    secret_bytes = b"stored-asset-symlink-secret"
    secret_path.write_bytes(secret_bytes)
    stored_name = "linked.wav"
    try:
        (asset_dir / stored_name).symlink_to(secret_path)
    except OSError as err:
        pytest.skip(f"symlink creation is unavailable: {err}")

    payload = _performance_csd_export_payload(
        gen_node_config={
            "mode": "ftgen",
            "tableNumber": 5,
            "startTime": 0,
            "tableSize": 16384,
            "routineNumber": 1,
            "normalize": True,
            "sampleAsset": {
                "asset_id": "asset-1",
                "original_name": "linked.wav",
                "stored_name": stored_name,
                "content_type": "audio/wav",
                "size_bytes": len(secret_bytes),
            },
            "sampleSkipTime": 0,
            "sampleFormat": 0,
            "sampleChannel": 0,
        }
    )

    with _client(tmp_path) as client:
        response = client.post("/api/bundles/export/performance-csd", json=payload)

    assert response.status_code == 400
    assert "escapes configured asset directory" in response.text
    assert secret_bytes not in response.content
    assert str(secret_path).encode("utf-8") not in response.content


def test_performance_csd_export_rejects_missing_stored_asset(tmp_path: Path) -> None:
    payload = _performance_csd_export_payload(
        sfload_node_config={
            "sampleAsset": {
                "asset_id": "asset-1",
                "original_name": "missing.sf2",
                "stored_name": "missing.sf2",
                "content_type": "audio/sf2",
                "size_bytes": 1,
            },
            "samplePath": "",
        }
    )

    with _client(tmp_path) as client:
        response = client.post("/api/bundles/export/performance-csd", json=payload)

    assert response.status_code == 400
    assert "does not exist on the backend" in response.text


def test_patch_bundle_export_uses_zip_when_gen01_named_routine_is_referenced(tmp_path: Path) -> None:
    asset_dir = tmp_path / "gen_audio_assets"
    asset_dir.mkdir(parents=True, exist_ok=True)
    stored_name = "sample.aiff"
    audio_bytes = b"FORMfake"
    (asset_dir / stored_name).write_bytes(audio_bytes)

    payload = {
        "sourcePatchId": "patch-1",
        "name": "Bundled Named GEN01 Patch",
        "description": "zip export for GEN01 routineName",
        "schema_version": 1,
        "graph": {
            "nodes": [{"id": "g1", "opcode": "GEN", "params": {}, "position": {"x": 0, "y": 0}}],
            "connections": [],
            "ui_layout": {
                "gen_nodes": {
                    "g1": {
                        "mode": "ftgen",
                        "tableNumber": 5,
                        "startTime": 0,
                        "tableSize": 0,
                        "routineNumber": 1,
                        "routineName": "GEN01",
                        "normalize": True,
                        "sampleAsset": {
                            "asset_id": "asset-1",
                            "original_name": "demo.aiff",
                            "stored_name": stored_name,
                            "content_type": "audio/aiff",
                            "size_bytes": len(audio_bytes),
                        },
                        "sampleSkipTime": 0,
                        "sampleFormat": 0,
                        "sampleChannel": 0,
                    }
                }
            },
            "engine_config": {"sr": 48000, "ksmps": 64, "nchnls": 2, "0dbfs": 1.0},
        },
    }

    with _client(tmp_path) as client:
        response = client.post("/api/bundles/export/patch", json=payload)
        assert response.status_code == 200
        assert response.headers["x-orchestron-export-format"] == "zip"

        with zipfile.ZipFile(BytesIO(response.content), "r") as archive:
            entries = set(archive.namelist())
            assert "instrument.orch.instrument.json" in entries
            assert f"audio/{stored_name}" in entries


def test_bundle_import_expand_restores_audio_files_with_identical_filename(tmp_path: Path) -> None:
    stored_name = "aa963aa1-921d-41f8-a250-2b0fa13713b3.aiff"
    audio_bytes = b"FORMfake"
    payload = {
        "sourcePatchId": "patch-1",
        "name": "Imported Patch",
        "description": "",
        "schema_version": 1,
        "graph": {
            "nodes": [{"id": "g1", "opcode": "GEN", "params": {}, "position": {"x": 0, "y": 0}}],
            "connections": [],
            "ui_layout": {
                "gen_nodes": {
                    "g1": {
                        "mode": "ftgen",
                        "tableNumber": 5,
                        "startTime": 0,
                        "tableSize": 0,
                        "routineNumber": 1,
                        "normalize": True,
                        "sampleAsset": {
                            "asset_id": "asset-1",
                            "original_name": "demo.aiff",
                            "stored_name": stored_name,
                            "content_type": "audio/aiff",
                            "size_bytes": len(audio_bytes),
                        },
                        "sampleSkipTime": 0,
                        "sampleFormat": 0,
                        "sampleChannel": 0,
                    }
                }
            },
            "engine_config": {"sr": 48000, "ksmps": 64, "nchnls": 2, "0dbfs": 1.0},
        },
    }

    archive_bytes = BytesIO()
    with zipfile.ZipFile(archive_bytes, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("anything.orch.instrument.json", json.dumps(payload).encode("utf-8"))
        archive.writestr(f"audio/{stored_name}", audio_bytes)

    with _client(tmp_path) as client:
        response = client.post(
            "/api/bundles/import/expand",
            content=archive_bytes.getvalue(),
            headers={
                "X-File-Name": "bundle.orch.instrument.zip",
                "Content-Type": "application/zip",
            },
        )
        assert response.status_code == 200
        parsed = response.json()
        assert parsed["name"] == "Imported Patch"
        stored_path = tmp_path / "gen_audio_assets" / stored_name
        assert stored_path.exists()
        assert stored_path.read_bytes() == audio_bytes


def test_bundle_import_rejects_declared_oversize_before_reading_body(tmp_path: Path) -> None:
    receive_calls = 0

    async def receive() -> dict[str, object]:
        nonlocal receive_calls
        receive_calls += 1
        raise AssertionError("Oversized bundle import body should not be read.")

    with _client(tmp_path, bundle_import_max_bytes=5) as client:
        status, body = _post_bundle_import_asgi(
            client,
            headers={
                "X-File-Name": "too-large.orch.zip",
                "Content-Type": "application/zip",
                "Content-Length": "6",
            },
            receive=receive,
        )

        assert status == 413
        assert b"Bundle import exceeds maximum request size (5 bytes)." in body
        assert receive_calls == 0
        assert list((tmp_path / "gen_audio_assets").iterdir()) == []


def test_bundle_import_rejects_stream_oversize_before_later_chunks(tmp_path: Path) -> None:
    chunks = [b"abc", b"def", b"this chunk must not be read"]
    chunk_index = 0

    async def receive() -> dict[str, object]:
        nonlocal chunk_index
        if chunk_index >= 2:
            raise AssertionError("Bundle import consumed beyond the oversized chunk.")
        body = chunks[chunk_index]
        chunk_index += 1
        return {"type": "http.request", "body": body, "more_body": True}

    with _client(tmp_path, bundle_import_max_bytes=5) as client:
        status, body = _post_bundle_import_asgi(
            client,
            headers={"X-File-Name": "stream.orch.zip", "Content-Type": "application/zip"},
            receive=receive,
        )

        assert status == 413
        assert b"Bundle import exceeds maximum request size (5 bytes)." in body
        assert chunk_index == 2
        assert list((tmp_path / "gen_audio_assets").iterdir()) == []


def test_bundle_import_rejects_zip_with_too_many_members(tmp_path: Path) -> None:
    archive_bytes = BytesIO()
    with zipfile.ZipFile(archive_bytes, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("patch.orch.instrument.json", b'{"name":"Small"}')
        archive.writestr("extra.txt", b"extra")

    with _client(tmp_path, bundle_import_zip_max_members=1) as client:
        response = client.post(
            "/api/bundles/import/expand",
            content=archive_bytes.getvalue(),
            headers={
                "X-File-Name": "bundle.orch.instrument.zip",
                "Content-Type": "application/zip",
            },
        )

        assert response.status_code == 413
        assert "Import ZIP contains too many members" in response.text
        assert list((tmp_path / "gen_audio_assets").iterdir()) == []


def test_bundle_import_rejects_zip_total_uncompressed_size_limit(tmp_path: Path) -> None:
    archive_bytes = BytesIO()
    with zipfile.ZipFile(archive_bytes, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("patch.orch.instrument.json", b'{"name":"Small"}')
        archive.writestr("extra.txt", b"x" * 128)

    with _client(tmp_path, bundle_import_zip_max_uncompressed_bytes=64) as client:
        response = client.post(
            "/api/bundles/import/expand",
            content=archive_bytes.getvalue(),
            headers={
                "X-File-Name": "bundle.orch.instrument.zip",
                "Content-Type": "application/zip",
            },
        )

        assert response.status_code == 413
        assert "Import ZIP exceeds maximum total uncompressed size" in response.text
        assert list((tmp_path / "gen_audio_assets").iterdir()) == []


def test_bundle_import_rejects_zip_bomb_style_oversized_audio_member(tmp_path: Path) -> None:
    stored_name = "sample.wav"
    payload = {
        "sourcePatchId": "patch-1",
        "name": "Oversized Audio",
        "description": "",
        "schema_version": 1,
        "graph": {
            "nodes": [{"id": "g1", "opcode": "GEN", "params": {}, "position": {"x": 0, "y": 0}}],
            "connections": [],
            "ui_layout": {
                "gen_nodes": {
                    "g1": {
                        "routineNumber": 1,
                        "sampleAsset": {
                            "asset_id": "asset-1",
                            "original_name": "sample.wav",
                            "stored_name": stored_name,
                            "content_type": "audio/wav",
                            "size_bytes": 128,
                        },
                    }
                }
            },
            "engine_config": {"sr": 48000, "ksmps": 64, "nchnls": 2, "0dbfs": 1.0},
        },
    }
    archive_bytes = BytesIO()
    with zipfile.ZipFile(archive_bytes, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("patch.orch.instrument.json", json.dumps(payload).encode("utf-8"))
        archive.writestr(f"audio/{stored_name}", b"x" * 128)

    assert len(archive_bytes.getvalue()) < 1024

    with _client(
        tmp_path,
        gen_audio_asset_max_bytes=64,
        bundle_import_max_bytes=1024,
        bundle_import_zip_max_uncompressed_bytes=4096,
    ) as client:
        response = client.post(
            "/api/bundles/import/expand",
            content=archive_bytes.getvalue(),
            headers={
                "X-File-Name": "bundle.orch.instrument.zip",
                "Content-Type": "application/zip",
            },
        )

        assert response.status_code == 413
        assert "Audio import payload exceeds maximum size (64 bytes)." in response.text
        assert list((tmp_path / "gen_audio_assets").iterdir()) == []


def test_bundle_import_rejects_repeated_valid_imports_after_byte_quota(tmp_path: Path) -> None:
    first_archive = _build_gen_asset_import_archive(stored_name="first.wav", audio_bytes=b"abcdef")
    second_archive = _build_gen_asset_import_archive(stored_name="second.wav", audio_bytes=b"ghijk")

    with _client(
        tmp_path,
        gen_audio_assets_max_total_bytes=10,
        bundle_import_max_bytes=4096,
    ) as client:
        first = client.post(
            "/api/bundles/import/expand",
            content=first_archive,
            headers={
                "X-File-Name": "first.orch.instrument.zip",
                "Content-Type": "application/zip",
            },
        )
        assert first.status_code == 200

        second = client.post(
            "/api/bundles/import/expand",
            content=second_archive,
            headers={
                "X-File-Name": "second.orch.instrument.zip",
                "Content-Type": "application/zip",
            },
        )

        assert second.status_code == 413
        assert "generated audio asset storage quota" in second.text
        stored_files = sorted(path.name for path in (tmp_path / "gen_audio_assets").iterdir())
        assert stored_files == ["first.wav"]


def test_bundle_import_rejects_over_quota_batch_without_partial_asset_writes(tmp_path: Path) -> None:
    payload = {
        "sourcePatchId": "patch-1",
        "name": "Two Assets",
        "description": "",
        "schema_version": 1,
        "graph": {
            "nodes": [
                {"id": "g1", "opcode": "GEN", "params": {}, "position": {"x": 0, "y": 0}},
                {"id": "s1", "opcode": "sfload", "params": {}, "position": {"x": 0, "y": 0}},
            ],
            "connections": [],
            "ui_layout": {
                "gen_nodes": {
                    "g1": {
                        "routineNumber": 1,
                        "sampleAsset": {
                            "asset_id": "asset-1",
                            "original_name": "first.wav",
                            "stored_name": "first.wav",
                            "content_type": "audio/wav",
                            "size_bytes": 6,
                        },
                    }
                },
                "sfload_nodes": {
                    "s1": {
                        "sampleAsset": {
                            "asset_id": "asset-2",
                            "original_name": "second.sf2",
                            "stored_name": "second.sf2",
                            "content_type": "audio/sf2",
                            "size_bytes": 6,
                        },
                        "samplePath": "",
                    }
                },
            },
            "engine_config": {"sr": 48000, "ksmps": 64, "nchnls": 2, "0dbfs": 1.0},
        },
    }
    archive_bytes = BytesIO()
    with zipfile.ZipFile(archive_bytes, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("two.orch.instrument.json", json.dumps(payload).encode("utf-8"))
        archive.writestr("audio/first.wav", b"abcdef")
        archive.writestr("audio/second.sf2", b"ghijkl")

    with _client(
        tmp_path,
        gen_audio_assets_max_total_bytes=10,
        bundle_import_max_bytes=4096,
    ) as client:
        response = client.post(
            "/api/bundles/import/expand",
            content=archive_bytes.getvalue(),
            headers={
                "X-File-Name": "two.orch.instrument.zip",
                "Content-Type": "application/zip",
            },
        )

        assert response.status_code == 413
        assert "generated audio asset storage quota" in response.text
        assert list((tmp_path / "gen_audio_assets").iterdir()) == []


def test_bundle_import_rejects_reserved_gen01_alias_stored_name(tmp_path: Path) -> None:
    archive_bytes = _build_gen_asset_import_archive(stored_name="soundin.1234", audio_bytes=b"abcdef")

    with _client(tmp_path, bundle_import_max_bytes=4096) as client:
        response = client.post(
            "/api/bundles/import/expand",
            content=archive_bytes,
            headers={
                "X-File-Name": "reserved.orch.instrument.zip",
                "Content-Type": "application/zip",
            },
        )

        assert response.status_code == 400
        assert "Invalid stored audio asset name" in response.text
        assert list((tmp_path / "gen_audio_assets").iterdir()) == []


def test_gen_asset_gc_only_removes_expired_staging_files_and_derived_aliases(tmp_path: Path) -> None:
    asset_dir = tmp_path / "gen_audio_assets"
    asset_dir.mkdir(parents=True, exist_ok=True)
    referenced = asset_dir / "referenced.wav"
    unreferenced = asset_dir / "unreferenced.wav"
    recent = asset_dir / "recent.wav"
    alias = asset_dir / "soundin.1234"
    temp = asset_dir / ".orphan.wav.12345678-1234-1234-1234-123456789012.import"
    referenced.write_bytes(b"ref")
    unreferenced.write_bytes(b"old")
    recent.write_bytes(b"new")
    alias.write_bytes(b"alias")
    temp.write_bytes(b"temp")
    for path in [referenced, unreferenced, alias, temp]:
        os.utime(path, (0, 0))

    service = GenAssetService(audio_dir=asset_dir, gc_min_age_seconds=60)
    removed_count = service.garbage_collect_unreferenced_assets(referenced_stored_names={"referenced.wav"})

    assert removed_count == 2
    assert referenced.exists()
    assert recent.exists()
    assert unreferenced.read_bytes() == b"old"
    assert not alias.exists()
    assert not temp.exists()


def test_startup_and_quota_retry_scan_references_without_rebuilding_the_library(tmp_path, monkeypatch):
    from backend.app.storage.repositories.patch_repository import PatchRepository
    from backend.app.storage.repositories.performance_repository import PerformanceRepository

    with _client(tmp_path) as client:
        names = set()

        def definition(label):
            asset = client.post("/api/assets/gen-audio", content=label.encode()).json()
            names.add(asset["stored_name"])
            row = _minimal_patch_payload(name=label)
            row["graph"]["ui_layout"]["sfload_nodes"] = {"sample": {"sampleAsset": asset}}
            return row

        client.post("/api/patches", json=definition("patch")).raise_for_status()
        client.post("/api/performances", json={"name": "Song", "config": {
            "patchDefinitions": [definition("song")]}}).raise_for_status()
        client.put("/api/app-state", json={"state": {"instrumentTabs": [
            {"patch": definition("draft")}]}}).raise_for_status()

    def unexpected(*args):
        pytest.fail("Asset collection must not rebuild complete library documents.")

    scans = []
    collect = GenAssetService.garbage_collect_unreferenced_assets

    def capture(self, **kwargs):
        scans.append(set(kwargs["referenced_stored_names"]))
        return collect(self, **kwargs)

    monkeypatch.setattr(PatchRepository, "_to_document", unexpected)
    monkeypatch.setattr(PerformanceRepository, "_to_document", unexpected)
    monkeypatch.setattr(GenAssetService, "garbage_collect_unreferenced_assets", capture)
    with _client(tmp_path, gen_audio_assets_max_count=3) as client:
        assert scans == [names]
        response = client.post("/api/assets/gen-audio", content=b"more")
        assert response.status_code == 413
        assert scans == [names, names]


def test_primary_assets_survive_empty_database_startup_and_quota_retry(tmp_path):
    directory = tmp_path / "gen_audio_assets"
    directory.mkdir()
    banks = {"kit.sf2": b"kit", "other.SF2": b"other", "bank.bin": b"RIFF\x04\0\0\0sfbk"}
    banks.update({"gen.wav": b"gen", "original.mp3": b"original", "sam-playback.wav": b"decoded",
                  "voices.syx": b"bank", ".imported.aiff": b"audio", "custom": b"raw"})
    for name, data in banks.items():
        (directory / name).write_bytes(data)
        os.utime(directory / name, (0, 0))
    with _client(tmp_path, gen_audio_assets_max_count=len(banks), gen_audio_asset_gc_min_age_seconds=0) as client:
        assert {p.name for p in directory.iterdir()} == set(banks)
        response = client.post("/api/assets/gen-audio", content=b"new", headers={"X-File-Name": "new.wav"})
        assert response.status_code == 413
        assert {p.name: p.read_bytes() for p in directory.iterdir()} == banks


def test_bundle_import_expand_restores_sfload_audio_asset(tmp_path: Path) -> None:
    stored_name = "piano.sf2"
    audio_bytes = b"RIFFfakeSF2"
    payload = {
        "sourcePatchId": "patch-1",
        "name": "Imported sfload Patch",
        "description": "",
        "schema_version": 1,
        "graph": {
            "nodes": [{"id": "s1", "opcode": "sfload", "params": {}, "position": {"x": 0, "y": 0}}],
            "connections": [],
            "ui_layout": {
                "sfload_nodes": {
                    "s1": {
                        "sampleAsset": {
                            "asset_id": "asset-1",
                            "original_name": "piano.sf2",
                            "stored_name": stored_name,
                            "content_type": "audio/sf2",
                            "size_bytes": len(audio_bytes),
                        },
                        "samplePath": "",
                    }
                }
            },
            "engine_config": {"sr": 48000, "ksmps": 64, "nchnls": 2, "0dbfs": 1.0},
        },
    }

    archive_bytes = BytesIO()
    with zipfile.ZipFile(archive_bytes, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("anything.orch.instrument.json", json.dumps(payload).encode("utf-8"))
        archive.writestr(f"audio/{stored_name}", audio_bytes)

    with _client(tmp_path) as client:
        response = client.post(
            "/api/bundles/import/expand",
            content=archive_bytes.getvalue(),
            headers={
                "X-File-Name": "bundle.orch.instrument.zip",
                "Content-Type": "application/zip",
            },
        )
        assert response.status_code == 200
        parsed = response.json()
        assert parsed["name"] == "Imported sfload Patch"
        stored_path = tmp_path / "gen_audio_assets" / stored_name
        assert stored_path.exists()
        assert stored_path.read_bytes() == audio_bytes


def _build_gen_asset_import_archive(*, stored_name: str, audio_bytes: bytes) -> bytes:
    payload = {
        "sourcePatchId": "patch-1",
        "name": "Imported Patch",
        "description": "",
        "schema_version": 1,
        "graph": {
            "nodes": [{"id": "g1", "opcode": "GEN", "params": {}, "position": {"x": 0, "y": 0}}],
            "connections": [],
            "ui_layout": {
                "gen_nodes": {
                    "g1": {
                        "routineNumber": 1,
                        "sampleAsset": {
                            "asset_id": "asset-1",
                            "original_name": stored_name,
                            "stored_name": stored_name,
                            "content_type": "audio/wav",
                            "size_bytes": len(audio_bytes),
                        },
                    }
                }
            },
            "engine_config": {"sr": 48000, "ksmps": 64, "nchnls": 2, "0dbfs": 1.0},
        },
    }
    archive_bytes = BytesIO()
    with zipfile.ZipFile(archive_bytes, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("patch.orch.instrument.json", json.dumps(payload).encode("utf-8"))
        archive.writestr(f"audio/{stored_name}", audio_bytes)
    return archive_bytes.getvalue()


def test_gen01_uploaded_asset_uses_numeric_filecode_alias(tmp_path: Path) -> None:
    asset_dir = tmp_path / "gen_audio_assets"
    asset_dir.mkdir(parents=True, exist_ok=True)
    stored_name = "sample.aiff"
    (asset_dir / stored_name).write_bytes(b"FORMfake")

    with _client(tmp_path) as client:
        patch_payload = {
            "name": "GEN01 Filename Workaround",
            "description": "GEN01 filename is emitted via string variable",
            "schema_version": 1,
            "graph": {
                "nodes": [
                    {"id": "g1", "opcode": "GEN", "params": {}, "position": {"x": 40, "y": 40}},
                    {"id": "v1", "opcode": "vco", "params": {"amp": 0.2, "freq": 220, "iwave": 1}, "position": {"x": 280, "y": 40}},
                    {"id": "o1", "opcode": "outs", "params": {}, "position": {"x": 520, "y": 40}},
                ],
                "connections": [
                    {"from_node_id": "g1", "from_port_id": "ift", "to_node_id": "v1", "to_port_id": "ifn"},
                    {"from_node_id": "v1", "from_port_id": "asig", "to_node_id": "o1", "to_port_id": "left"},
                    {"from_node_id": "v1", "from_port_id": "asig", "to_node_id": "o1", "to_port_id": "right"},
                ],
                "ui_layout": {
                    "gen_nodes": {
                        "g1": {
                            "mode": "ftgen",
                            "tableNumber": 5,
                            "startTime": 0,
                            "tableSize": 0,
                            "routineNumber": 1,
                            "normalize": True,
                            "sampleAsset": {
                                "asset_id": "asset-1",
                                "original_name": "demo.aiff",
                                "stored_name": stored_name,
                                "content_type": "audio/aiff",
                                "size_bytes": 8,
                            },
                            "sampleSkipTime": 0,
                            "sampleFormat": 0,
                            "sampleChannel": 0,
                        }
                    }
                },
                "engine_config": {"sr": 48000, "ksmps": 64, "nchnls": 2, "0dbfs": 1.0},
            },
        }

        create_patch = client.post("/api/patches", json=patch_payload)
        assert create_patch.status_code == 201
        patch_id = create_patch.json()["id"]

        create_session = client.post("/api/sessions", json={"patch_id": patch_id})
        assert create_session.status_code == 201
        session_id = create_session.json()["session_id"]

        compile_response = client.post(f"/api/sessions/{session_id}/compile")
        assert compile_response.status_code == 200
        compiled_orc = compile_response.json()["orc"]

        gen01_line = next(line.strip() for line in orc_code_lines(compiled_orc) if " ftgen 5, 0, 0, 1," in line)
        assert "ftgenonce" not in gen01_line
        assert '"sample.aiff"' not in gen01_line
        assert "S_g1_gen01_file" not in gen01_line
        assert gen01_line.endswith(", 0, 0, 0")

        gen_args = gen01_line.split(" ftgen ", 1)[1].split(", ")
        assert len(gen_args) == 8
        filecode = int(gen_args[4])
        alias_path = asset_dir / f"soundin.{filecode}"
        assert alias_path.exists()
        assert alias_path.samefile(asset_dir / stored_name)


@pytest.mark.parametrize(
    ("node_kind", "sample_path"),
    [
        ("gen", "absolute"),
        ("gen", "../secret.wav"),
        ("sfload", "absolute"),
        ("sfload", "../secret.sf2"),
    ],
)
def test_session_compile_rejects_raw_sample_paths(
    tmp_path: Path,
    node_kind: str,
    sample_path: str,
) -> None:
    secret_path = tmp_path / "outside-secret.bin"
    secret_bytes = b"session-raw-sample-path-secret"
    secret_path.write_bytes(secret_bytes)
    resolved_sample_path = str(secret_path) if sample_path == "absolute" else sample_path

    nodes = [
        {"id": "a1", "opcode": "const_a", "params": {"value": 0.05}, "position": {"x": 20, "y": 20}},
        {"id": "o1", "opcode": "outs", "params": {}, "position": {"x": 200, "y": 20}},
    ]
    connections = [
        {"from_node_id": "a1", "from_port_id": "aout", "to_node_id": "o1", "to_port_id": "left"},
        {"from_node_id": "a1", "from_port_id": "aout", "to_node_id": "o1", "to_port_id": "right"},
    ]
    ui_layout: dict[str, object] = {}
    if node_kind == "gen":
        nodes.extend(
            [
                {"id": "g1", "opcode": "GEN", "params": {}, "position": {"x": 40, "y": 120}},
                {"id": "v1", "opcode": "vco", "params": {"amp": 0.2, "freq": 220, "iwave": 1}, "position": {"x": 280, "y": 120}},
            ]
        )
        connections.append({"from_node_id": "g1", "from_port_id": "ift", "to_node_id": "v1", "to_port_id": "ifn"})
        ui_layout["gen_nodes"] = {
            "g1": {
                "mode": "ftgen",
                "tableNumber": 5,
                "startTime": 0,
                "tableSize": 16384,
                "routineNumber": 1,
                "routineName": "GEN01" if node_kind == "gen_named" else "",
                "normalize": True,
                "sampleAsset": None,
                "samplePath": resolved_sample_path,
                "sampleSkipTime": 0,
                "sampleFormat": 0,
                "sampleChannel": 0,
            }
        }
    else:
        nodes.append({"id": "s1", "opcode": "sfload", "params": {}, "position": {"x": 40, "y": 120}})
        ui_layout["sfload_nodes"] = {"s1": {"sampleAsset": None, "samplePath": resolved_sample_path}}

    patch_payload = {
        "name": "Raw samplePath compile rejection",
        "description": "raw sample paths must not reach Csound",
        "schema_version": 1,
        "graph": {
            "nodes": nodes,
            "connections": connections,
            "ui_layout": ui_layout,
            "engine_config": {"sr": 48000, "ksmps": 64, "nchnls": 2, "0dbfs": 1.0},
        },
    }

    with _client(tmp_path) as client:
        create_patch = client.post("/api/patches", json=patch_payload)
        assert create_patch.status_code == 201
        patch_id = create_patch.json()["id"]
        create_session = client.post("/api/sessions", json={"patch_id": patch_id})
        assert create_session.status_code == 201

        compile_response = client.post(f"/api/sessions/{create_session.json()['session_id']}/compile")

    assert compile_response.status_code == 422
    diagnostics = compile_response.json()["detail"]["diagnostics"]
    assert any("uses samplePath" in item for item in diagnostics)
    assert secret_bytes not in compile_response.content
    assert str(secret_path).encode("utf-8") not in compile_response.content


def test_session_compile_rejects_sfload_legacy_filename_param(tmp_path: Path) -> None:
    secret_path = tmp_path / "legacy-secret.sf2"
    secret_bytes = b"session-legacy-filename-secret"
    secret_path.write_bytes(secret_bytes)

    patch_payload = {
        "name": "Legacy sfload filename rejection",
        "description": "raw sfload filename params must not reach Csound",
        "schema_version": 1,
        "graph": {
            "nodes": [
                {"id": "a1", "opcode": "const_a", "params": {"value": 0.05}, "position": {"x": 20, "y": 20}},
                {"id": "o1", "opcode": "outs", "params": {}, "position": {"x": 200, "y": 20}},
                {"id": "s1", "opcode": "sfload", "params": {"filename": str(secret_path)}, "position": {"x": 40, "y": 120}},
            ],
            "connections": [
                {"from_node_id": "a1", "from_port_id": "aout", "to_node_id": "o1", "to_port_id": "left"},
                {"from_node_id": "a1", "from_port_id": "aout", "to_node_id": "o1", "to_port_id": "right"},
            ],
            "ui_layout": {},
            "engine_config": {"sr": 48000, "ksmps": 64, "nchnls": 2, "0dbfs": 1.0},
        },
    }

    with _client(tmp_path) as client:
        create_patch = client.post("/api/patches", json=patch_payload)
        assert create_patch.status_code == 201
        patch_id = create_patch.json()["id"]
        create_session = client.post("/api/sessions", json={"patch_id": patch_id})
        assert create_session.status_code == 201

        compile_response = client.post(f"/api/sessions/{create_session.json()['session_id']}/compile")

    assert compile_response.status_code == 422
    diagnostics = compile_response.json()["detail"]["diagnostics"]
    assert any("raw filename parameter" in item for item in diagnostics)
    assert secret_bytes not in compile_response.content
    assert str(secret_path).encode("utf-8") not in compile_response.content


def test_session_start_rejects_raw_sample_path_before_csound_start(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def fail_if_csound_starts(*_args: object, **_kwargs: object) -> object:
        raise AssertionError("CsoundWorker.start should not be called for raw samplePath patches")

    monkeypatch.setattr("backend.app.engine.csound_worker.CsoundWorker.start", fail_if_csound_starts)
    secret_path = tmp_path / "runtime-secret.sf2"
    secret_bytes = b"runtime-raw-sample-path-secret"
    secret_path.write_bytes(secret_bytes)

    patch_payload = {
        "name": "Runtime raw samplePath rejection",
        "description": "start must fail before Csound sees raw paths",
        "schema_version": 1,
        "graph": {
            "nodes": [
                {"id": "a1", "opcode": "const_a", "params": {"value": 0.05}, "position": {"x": 20, "y": 20}},
                {"id": "o1", "opcode": "outs", "params": {}, "position": {"x": 200, "y": 20}},
                {"id": "s1", "opcode": "sfload", "params": {}, "position": {"x": 40, "y": 120}},
            ],
            "connections": [
                {"from_node_id": "a1", "from_port_id": "aout", "to_node_id": "o1", "to_port_id": "left"},
                {"from_node_id": "a1", "from_port_id": "aout", "to_node_id": "o1", "to_port_id": "right"},
            ],
            "ui_layout": {"sfload_nodes": {"s1": {"sampleAsset": None, "samplePath": str(secret_path)}}},
            "engine_config": {"sr": 48000, "ksmps": 64, "nchnls": 2, "0dbfs": 1.0},
        },
    }

    with _client(tmp_path) as client:
        create_patch = client.post("/api/patches", json=patch_payload)
        assert create_patch.status_code == 201
        patch_id = create_patch.json()["id"]
        create_session = client.post("/api/sessions", json={"patch_id": patch_id})
        assert create_session.status_code == 201

        start_response = client.post(f"/api/sessions/{create_session.json()['session_id']}/start")

    assert start_response.status_code == 422
    diagnostics = start_response.json()["detail"]["diagnostics"]
    assert any("uses samplePath" in item for item in diagnostics)
    assert secret_bytes not in start_response.content
    assert str(secret_path).encode("utf-8") not in start_response.content


def test_gen01_ftgenonce_mode_is_coerced_to_ftgen(tmp_path: Path) -> None:
    asset_dir = tmp_path / "gen_audio_assets"
    asset_dir.mkdir(parents=True, exist_ok=True)
    stored_name = "sample.aiff"
    (asset_dir / stored_name).write_bytes(b"FORMfake")

    with _client(tmp_path) as client:
        patch_payload = {
            "name": "GEN01 ftgenonce coercion",
            "description": "GEN01 should compile as ftgen to avoid ftgenonce.iS runtime issue",
            "schema_version": 1,
            "graph": {
                "nodes": [
                    {"id": "g1", "opcode": "GEN", "params": {}, "position": {"x": 40, "y": 40}},
                    {"id": "v1", "opcode": "vco", "params": {"amp": 0.2, "freq": 220, "iwave": 1}, "position": {"x": 280, "y": 40}},
                    {"id": "o1", "opcode": "outs", "params": {}, "position": {"x": 520, "y": 40}},
                ],
                "connections": [
                    {"from_node_id": "g1", "from_port_id": "ift", "to_node_id": "v1", "to_port_id": "ifn"},
                    {"from_node_id": "v1", "from_port_id": "asig", "to_node_id": "o1", "to_port_id": "left"},
                    {"from_node_id": "v1", "from_port_id": "asig", "to_node_id": "o1", "to_port_id": "right"},
                ],
                "ui_layout": {
                    "gen_nodes": {
                        "g1": {
                            "mode": "ftgenonce",
                            "tableNumber": 5,
                            "startTime": 0,
                            "tableSize": 16384,
                            "routineNumber": 1,
                            "normalize": True,
                            "sampleAsset": {
                                "asset_id": "asset-1",
                                "original_name": "demo.aiff",
                                "stored_name": stored_name,
                                "content_type": "audio/aiff",
                                "size_bytes": 8,
                            },
                            "sampleSkipTime": 0,
                            "sampleFormat": 0,
                            "sampleChannel": 0,
                        }
                    }
                },
                "engine_config": {"sr": 48000, "ksmps": 64, "nchnls": 2, "0dbfs": 1.0},
            },
        }

        create_patch = client.post("/api/patches", json=patch_payload)
        assert create_patch.status_code == 201
        patch_id = create_patch.json()["id"]

        create_session = client.post("/api/sessions", json={"patch_id": patch_id})
        assert create_session.status_code == 201
        session_id = create_session.json()["session_id"]

        compile_response = client.post(f"/api/sessions/{session_id}/compile")
        assert compile_response.status_code == 200
        compiled_orc = compile_response.json()["orc"]

        gen01_line = next(line.strip() for line in orc_code_lines(compiled_orc) if " ftgen 5, " in line)
        assert " ftgenonce " not in gen01_line
        assert "S_g1_gen01_file" not in gen01_line


def test_gen_meta_opcode_supports_gen08_gen11_gen17_gen20(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        patch_payload = {
            "name": "GEN 8 11 17 20",
            "description": "Routine-specific GEN forms compile correctly",
            "schema_version": 1,
            "graph": {
                "nodes": [
                    {"id": "g8", "opcode": "GEN", "params": {}, "position": {"x": 40, "y": 40}},
                    {"id": "g11", "opcode": "GEN", "params": {}, "position": {"x": 40, "y": 40}},
                    {"id": "g17", "opcode": "GEN", "params": {}, "position": {"x": 40, "y": 180}},
                    {"id": "g20", "opcode": "GEN", "params": {}, "position": {"x": 40, "y": 320}},
                    {"id": "v1", "opcode": "vco", "params": {"amp": 0.2, "freq": 220, "iwave": 1}, "position": {"x": 300, "y": 40}},
                    {"id": "o1", "opcode": "outs", "params": {}, "position": {"x": 540, "y": 40}},
                ],
                "connections": [
                    {"from_node_id": "g11", "from_port_id": "ift", "to_node_id": "v1", "to_port_id": "ifn"},
                    {"from_node_id": "v1", "from_port_id": "asig", "to_node_id": "o1", "to_port_id": "left"},
                    {"from_node_id": "v1", "from_port_id": "asig", "to_node_id": "o1", "to_port_id": "right"},
                ],
                "ui_layout": {
                    "gen_nodes": {
                        "g8": {
                            "mode": "ftgen",
                            "tableNumber": 8,
                            "startTime": 0,
                            "tableSize": 512,
                            "routineNumber": 8,
                            "normalize": True,
                            "segmentStartValue": 1,
                            "segments": [
                                {"length": 0.3, "value": 0.5},
                                {"length": 0.7, "value": 0.125},
                            ],
                        },
                        "g11": {
                            "mode": "ftgen",
                            "tableNumber": 11,
                            "startTime": 0,
                            "tableSize": 2048,
                            "routineNumber": 11,
                            "normalize": True,
                            "gen11HarmonicCount": 8,
                            "gen11LowestHarmonic": 2,
                            "gen11Multiplier": 0.5,
                        },
                        "g17": {
                            "mode": "ftgen",
                            "tableNumber": 17,
                            "startTime": 0,
                            "tableSize": 128,
                            "routineNumber": 17,
                            "normalize": False,
                            "gen17Pairs": [
                                {"x": 0, "y": 60},
                                {"x": 12, "y": 62},
                                {"x": 24, "y": 67},
                            ],
                        },
                        "g20": {
                            "mode": "ftgenonce",
                            "tableNumber": 20,
                            "tableSize": 1024,
                            "routineNumber": 20,
                            "normalize": True,
                            "gen20WindowType": 7,
                            "gen20Max": 1,
                            "gen20Opt": 6.8,
                        },
                    }
                },
                "engine_config": {"sr": 48000, "ksmps": 64, "nchnls": 2, "0dbfs": 1.0},
            },
        }

        create_patch = client.post("/api/patches", json=patch_payload)
        assert create_patch.status_code == 201
        patch_id = create_patch.json()["id"]

        create_session = client.post("/api/sessions", json={"patch_id": patch_id})
        assert create_session.status_code == 201
        session_id = create_session.json()["session_id"]

        compile_response = client.post(f"/api/sessions/{session_id}/compile")
        assert compile_response.status_code == 200
        compiled_orc = compile_response.json()["orc"]

        gen08_line = next(line.strip() for line in orc_code_lines(compiled_orc) if " ftgen 8, 0, 512, 8," in line)
        assert gen08_line.endswith("ftgen 8, 0, 512, 8, 1, 0.3, 0.5, 0.7, 0.125")

        gen11_line = next(line.strip() for line in orc_code_lines(compiled_orc) if " ftgen 11, 0, 2048, 11," in line)
        assert gen11_line.endswith("ftgen 11, 0, 2048, 11, 8, 2, 0.5")

        gen17_line = next(line.strip() for line in orc_code_lines(compiled_orc) if " ftgen 17, 0, 128, -17," in line)
        assert gen17_line.endswith("ftgen 17, 0, 128, -17, 0, 60, 12, 62, 24, 67")

        gen20_line = next(line.strip() for line in orc_code_lines(compiled_orc) if " ftgenonce 20, 0, 1024, 20," in line)
        assert gen20_line.endswith("ftgenonce 20, 0, 1024, 20, 7, 1, 6.8")


def test_gen_meta_opcode_supports_genpadsynth_named_routine(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        patch_payload = {
            "name": "GENpadsynth",
            "description": "Named padsynth GEN routine compiles correctly",
            "schema_version": 1,
            "graph": {
                "nodes": [
                    {"id": "gpad", "opcode": "GEN", "params": {}, "position": {"x": 40, "y": 40}},
                    {"id": "v1", "opcode": "vco", "params": {"amp": 0.2, "freq": 220, "iwave": 1}, "position": {"x": 300, "y": 40}},
                    {"id": "o1", "opcode": "outs", "params": {}, "position": {"x": 540, "y": 40}},
                ],
                "connections": [
                    {"from_node_id": "gpad", "from_port_id": "ift", "to_node_id": "v1", "to_port_id": "ifn"},
                    {"from_node_id": "v1", "from_port_id": "asig", "to_node_id": "o1", "to_port_id": "left"},
                    {"from_node_id": "v1", "from_port_id": "asig", "to_node_id": "o1", "to_port_id": "right"},
                ],
                "ui_layout": {
                    "gen_nodes": {
                        "gpad": {
                            "mode": "ftgenonce",
                            "tableNumber": 21,
                            "tableSize": 262144,
                            "routineNumber": 10,
                            "routineName": "padsynth",
                            "normalize": False,
                            "rawArgsText": "261.625565, 55, 0, 1, 1, 1, 1, 0.5, 0.25",
                        }
                    }
                },
                "engine_config": {"sr": 48000, "ksmps": 64, "nchnls": 2, "0dbfs": 1.0},
            },
        }

        create_patch = client.post("/api/patches", json=patch_payload)
        assert create_patch.status_code == 201
        patch_id = create_patch.json()["id"]

        create_session = client.post("/api/sessions", json={"patch_id": patch_id})
        assert create_session.status_code == 201
        session_id = create_session.json()["session_id"]

        compile_response = client.post(f"/api/sessions/{session_id}/compile")
        assert compile_response.status_code == 200
        compiled_orc = compile_response.json()["orc"]

        padsynth_line = next(line.strip() for line in orc_code_lines(compiled_orc) if ' ftgenonce 21, 0, 262144, "padsynth",' in line)
        assert padsynth_line.endswith('ftgenonce 21, 0, 262144, "padsynth", 261.625565, 55, 0, 1, 1, 1, 1, 0.5, 0.25')


def test_additional_opcode_references_are_available(tmp_path: Path) -> None:
    expected_urls = {
        "ampmidi": "https://csound.com/docs/manual/ampmidi.html",
        "ampmidicurve": "https://csound.com/docs/manual/ampmidicurve.html",
        "ampmidid": "https://csound.com/docs/manual/ampmidid.html",
        "lfo": "https://csound.com/docs/manual/lfo.html",
        "jitter": "https://csound.com/docs/manual/jitter.html",
        "oscil3": "https://csound.com/docs/manual/oscil3.html",
        "poscil3": "https://csound.com/docs/manual/poscil3.html",
        "vibr": "https://csound.com/docs/manual/vibr.html",
        "vibrato": "https://csound.com/docs/manual/vibrato.html",
        "vosim": "https://csound.com/docs/manual/vosim.html",
        "voice": "https://csound.com/docs/manual/voice.html",
        "fmb3": "https://csound.com/docs/manual/fmb3.html",
        "fmbell": "https://csound.com/docs/manual/fmbell.html",
        "fmmetal": "https://csound.com/docs/manual/fmmetal.html",
        "fmpercfl": "https://csound.com/docs/manual/fmpercfl.html",
        "fmrhode": "https://csound.com/docs/manual/fmrhode.html",
        "fmvoice": "https://csound.com/docs/manual/fmvoice.html",
        "fmwurlie": "https://csound.com/docs/manual/fmwurlie.html",
        "madsr": "https://csound.com/docs/manual/madsr.html",
        "mxadsr": "https://csound.com/docs/manual/mxadsr.html",
        "pinker": "https://csound.com/docs/manual/pinker.html",
        "pinkish": "https://csound.com/docs/manual/pinkish.html",
        "noise": "https://csound.com/docs/manual/noise.html",
        "random": "https://csound.com/docs/manual/random.html",
        "randomh": "https://csound.com/docs/manual/randomh.html",
        "randomi": "https://csound.com/docs/manual/randomi.html",
        "release": "https://csound.com/docs/manual/release.html",
        "pluck": "https://csound.com/docs/manual/pluck.html",
        "sekere": "https://csound.com/docs/manual/sekere.html",
        "sleighbells": "https://csound.com/docs/manual/sleighbells.html",
        "wgpluck2": "https://csound.com/docs/manual/wgpluck2.html",
        "wgflute": "https://csound.com/docs/manual/wgflute.html",
        "wgclar": "https://csound.com/docs/manual/wgclar.html",
        "wgbow": "https://csound.com/docs/manual/wgbow.html",
        "wgbowedbar": "https://csound.com/docs/manual/wgbowedbar.html",
        "wguide2": "https://csound.com/docs/manual/wguide2.html",
        "pan2": "https://csound.com/docs/manual/pan2.html",
        "delay": "https://csound.com/docs/manual/delay.html",
        "delayk": "https://csound.com/docs/manual/delayk.html",
        "delayr": "https://csound.com/docs/manual/delayr.html",
        "delayw": "https://csound.com/docs/manual/delayw.html",
        "deltap": "https://csound.com/docs/manual/deltap.html",
        "deltap3": "https://csound.com/docs/manual/deltap3.html",
        "vdelay3": "https://csound.com/docs/manual/vdelay3.html",
        "vdelayxs": "https://csound.com/docs/manual/vdelayxs.html",
        "flanger": "https://csound.com/docs/manual/flanger.html",
        "comb": "https://csound.com/docs/manual/comb.html",
        "vcomb": "https://csound.com/docs/manual/vcomb.html",
        "reverb2": "https://csound.com/docs/manual/reverb2.html",
        "platerev": "https://csound.com/docs/manual/platerev.html",
        "limit": "https://csound.com/docs/manual/limit.html",
        "dam": "https://csound.com/docs/manual/dam.html",
        "follow2": "https://csound.com/docs/manual/follow2.html",
        "exciter": "https://csound.com/docs/manual/exciter.html",
        "distort1": "https://csound.com/docs/manual/distort1.html",
        "powershape": "https://csound.com/docs/manual/powershape.html",
        "pvsanal": "https://csound.com/docs/manual/pvsanal.html",
        "pvsmorph": "https://csound.com/docs/manual/pvsmorph.html",
        "pvshift": "https://csound.com/docs/manual/pvshift.html",
        "pvsynth": "https://csound.com/docs/manual/pvsynth.html",
        "pvsosc": "https://csound.com/docs/manual/pvsosc.html",
        "pvsvoc": "https://csound.com/docs/manual/pvsvoc.html",
        "pvswarp": "https://csound.com/docs/manual/pvswarp.html",
        "pvsmooth": "https://csound.com/docs/manual/pvsmooth.html",
        "fold": "https://csound.com/docs/manual/fold.html",
        "gbuzz": "https://csound.com/docs/manual/gbuzz.html",
        "grain": "https://csound.com/docs/manual/grain.html",
        "grain2": "https://csound.com/docs/manual/grain2.html",
        "grain3": "https://csound.com/docs/manual/grain3.html",
        "granule": "https://csound.com/docs/manual/granule.html",
        "diode_ladder": "https://csound.com/docs/manual/diode_ladder.html",
        "expseg": "https://csound.com/docs/manual/expseg.html",
        "expsega": "https://csound.com/docs/manual/expsega.html",
        "expsegr": "https://csound.com/docs/manual/expsegr.html",
        "expon": "https://csound.com/docs/manual/expon.html",
        "linenr": "https://csound.com/docs/manual/linenr.html",
        "envlpxr": "https://csound.com/docs/manual/envlpxr.html",
        "transegr": "https://csound.com/docs/manual/transegr.html",
        "linseg": "https://csound.com/docs/manual/linseg.html",
        "linsegr": "https://csound.com/docs/manual/linsegr.html",
        "foscili": "https://csound.com/docs/manual/foscili.html",
        "ftgenonce": "https://csound.com/docs/manual/ftgenonce.html",
        "marimba": "https://csound.com/docs/manual/marimba.html",
        "moog": "https://csound.com/docs/manual/moog.html",
        "moogladder2": "https://csound.com/docs/manual/moogladder2.html",
        "moogvcf": "https://csound.com/docs/manual/moogvcf.html",
        "rezzy": "https://csound.com/docs/manual/rezzy.html",
        "resonx": "https://csound.com/docs/manual/resonx.html",
        "vclpf": "https://csound.com/docs/manual/vclpf.html",
        "tbvcf": "https://csound.com/docs/manual/tbvcf.html",
        "statevar": "https://csound.com/docs/manual/statevar.html",
        "skf": "https://csound.com/docs/manual/skf.html",
        "butterlp": "https://csound.com/docs/manual/butterlp.html",
        "butterbp": "https://csound.com/docs/manual/butterbp.html",
        "butterhp": "https://csound.com/docs/manual/butterhp.html",
        "butterbr": "https://csound.com/docs/manual/butterbr.html",
        "clip": "https://csound.com/docs/manual/clip.html",
        "fof": "https://csound.com/docs/manual/fof.html",
        "fof2": "https://csound.com/docs/manual/fof2.html",
        "fofilter": "https://csound.com/docs/manual/fofilter.html",
        "outletk": "https://csound.com/docs/manual/outletk.html",
        "outleta": "https://csound.com/docs/manual/outleta.html",
        "inletk": "https://csound.com/docs/manual/inletk.html",
        "inleta": "https://csound.com/docs/manual/inleta.html",
        "maxalloc": "https://csound.com/docs/manual/maxalloc.html",
        "notnum": "https://csound.com/docs/manual/notnum.html",
        "ntrpol": "https://csound.com/docs/manual/ntrpol.html",
        "rms": "https://csound.com/docs/manual/rms.html",
        "samphold": "https://csound.com/docs/manual/samphold.html",
        "portk": "https://csound.com/docs/manual/portk.html",
        "downsamp": "https://csound.com/docs/manual/downsamp.html",
        "sfload": "https://csound.com/docs/manual/sfload.html",
        "sfplay3": "https://csound.com/docs/manual/sfplay3.html",
        "sfinstr3": "https://csound.com/docs/manual/sfinstr3.html",
        "syncphasor": "https://csound.com/docs/manual/syncphasor.html",
        "upsamp": "https://csound.com/docs/manual/upsamp.html",
        "vco2": "https://csound.com/docs/manual/vco2.html",
        "vco2init": "https://csound.com/docs/manual/vco2init.html",
        "xtratim": "https://csound.com/docs/manual/xtratim.html",
        "dripwater": "https://csound.com/docs/manual/dripwater.html",
    }

    with _client(tmp_path) as client:
        response = client.get("/api/opcodes")
        assert response.status_code == 200
        opcodes_by_name = {item["name"]: item for item in response.json()}

        for opcode_name, expected_url in expected_urls.items():
            assert opcode_name in opcodes_by_name
            assert opcodes_by_name[opcode_name]["documentation_url"] == expected_url

        linseg_inputs = {item["id"]: item for item in opcodes_by_name["linseg"]["inputs"]}
        assert linseg_inputs["ia"]["required"] is True
        assert linseg_inputs["idur1"]["required"] is True
        assert linseg_inputs["ib"]["required"] is True
        assert linseg_inputs["idur2"]["required"] is False
        assert linseg_inputs["ic"]["required"] is False
        assert linseg_inputs["idur3"]["required"] is False
        assert linseg_inputs["id"]["required"] is False

        linsegr_inputs = {item["id"]: item for item in opcodes_by_name["linsegr"]["inputs"]}
        for required_port in ["ia", "idur1", "ib", "irel", "iz"]:
            assert linsegr_inputs[required_port]["required"] is True

        expsegr_inputs = {item["id"]: item for item in opcodes_by_name["expsegr"]["inputs"]}
        expsegr_outputs = {item["id"]: item for item in opcodes_by_name["expsegr"]["outputs"]}
        assert opcodes_by_name["expsegr"]["category"] == "envelope"
        for required_port in ["ia", "idur1", "ib", "irel", "iz"]:
            assert expsegr_inputs[required_port]["required"] is True
        assert expsegr_outputs["kenv"]["signal_type"] == "k"

        expon_inputs = {item["id"]: item for item in opcodes_by_name["expon"]["inputs"]}
        expon_outputs = {item["id"]: item for item in opcodes_by_name["expon"]["outputs"]}
        assert opcodes_by_name["expon"]["category"] == "envelope"
        assert list(expon_inputs.keys()) == ["ia", "idur", "ib"]
        assert expon_outputs["kenv"]["signal_type"] == "k"

        linenr_inputs = {item["id"]: item for item in opcodes_by_name["linenr"]["inputs"]}
        linenr_outputs = {item["id"]: item for item in opcodes_by_name["linenr"]["outputs"]}
        assert opcodes_by_name["linenr"]["category"] == "envelope"
        assert linenr_inputs["kamp"]["signal_type"] == "k"
        assert linenr_inputs["kamp"]["accepted_signal_types"] == ["k", "i"]
        assert linenr_inputs["iatdec"]["default"] == 0.01
        assert linenr_outputs["kenv"]["signal_type"] == "k"

        envlpxr_inputs = {item["id"]: item for item in opcodes_by_name["envlpxr"]["inputs"]}
        envlpxr_outputs = {item["id"]: item for item in opcodes_by_name["envlpxr"]["outputs"]}
        assert opcodes_by_name["envlpxr"]["category"] == "envelope"
        assert envlpxr_inputs["kamp"]["accepted_signal_types"] == ["k", "i"]
        assert envlpxr_inputs["ixmod"]["required"] is False
        assert envlpxr_inputs["irind"]["required"] is False
        assert envlpxr_outputs["kenv"]["signal_type"] == "k"

        transegr_inputs = {item["id"]: item for item in opcodes_by_name["transegr"]["inputs"]}
        transegr_outputs = {item["id"]: item for item in opcodes_by_name["transegr"]["outputs"]}
        assert opcodes_by_name["transegr"]["category"] == "envelope"
        assert list(transegr_inputs.keys()) == ["ia", "idur1", "itype1", "ib", "idur2", "itype2", "ic"]
        assert transegr_outputs["kenv"]["signal_type"] == "k"

        sfload_inputs = opcodes_by_name["sfload"]["inputs"]
        sfload_outputs = {item["id"]: item for item in opcodes_by_name["sfload"]["outputs"]}
        assert sfload_inputs == []
        assert sfload_outputs["ifilhandle"]["signal_type"] == "i"

        syncphasor_inputs = {item["id"]: item for item in opcodes_by_name["syncphasor"]["inputs"]}
        syncphasor_outputs = {item["id"]: item for item in opcodes_by_name["syncphasor"]["outputs"]}
        assert syncphasor_inputs["xcps"]["signal_type"] == "k"
        assert syncphasor_inputs["xcps"]["accepted_signal_types"] == ["a", "k", "i"]
        assert syncphasor_inputs["asyncin"]["signal_type"] == "a"
        assert syncphasor_inputs["asyncin"]["default"] == 0
        assert syncphasor_inputs["iphs"]["required"] is False
        assert syncphasor_outputs["aphase"]["signal_type"] == "a"
        assert syncphasor_outputs["asyncout"]["signal_type"] == "a"

        voice_inputs = {item["id"]: item for item in opcodes_by_name["voice"]["inputs"]}
        voice_outputs = {item["id"]: item for item in opcodes_by_name["voice"]["outputs"]}
        assert opcodes_by_name["voice"]["category"] == "oscillator"
        assert voice_inputs["kamp"]["signal_type"] == "k"
        assert voice_inputs["kfreq"]["signal_type"] == "k"
        assert voice_inputs["kform"]["default"] == 1
        assert voice_inputs["ifn"]["signal_type"] == "i"
        assert voice_inputs["ivfn"]["signal_type"] == "i"
        assert voice_outputs["asig"]["signal_type"] == "a"

        vosim_inputs = {item["id"]: item for item in opcodes_by_name["vosim"]["inputs"]}
        vosim_outputs = {item["id"]: item for item in opcodes_by_name["vosim"]["outputs"]}
        assert opcodes_by_name["vosim"]["category"] == "oscillator"
        assert vosim_inputs["kamp"]["signal_type"] == "k"
        assert vosim_inputs["kfund"]["signal_type"] == "k"
        assert vosim_inputs["ifn"]["signal_type"] == "i"
        assert vosim_inputs["iskip"]["required"] is False
        assert vosim_outputs["asig"]["signal_type"] == "a"

        moogvcf_inputs = {item["id"]: item for item in opcodes_by_name["moogvcf"]["inputs"]}
        moogvcf_outputs = {item["id"]: item for item in opcodes_by_name["moogvcf"]["outputs"]}
        assert moogvcf_inputs["xfco"]["accepted_signal_types"] == ["a", "k", "i"]
        assert moogvcf_inputs["xres"]["accepted_signal_types"] == ["a", "k", "i"]
        assert moogvcf_inputs["iscale"]["required"] is False
        assert moogvcf_inputs["iskip"]["required"] is False
        assert moogvcf_outputs["aout"]["signal_type"] == "a"

        upsamp_inputs = {item["id"]: item for item in opcodes_by_name["upsamp"]["inputs"]}
        upsamp_outputs = {item["id"]: item for item in opcodes_by_name["upsamp"]["outputs"]}
        assert upsamp_inputs["ksig"]["signal_type"] == "k"
        assert upsamp_inputs["ksig"]["accepted_signal_types"] == ["k", "i"]
        assert upsamp_outputs["aout"]["signal_type"] == "a"

        statevar_inputs = {item["id"]: item for item in opcodes_by_name["statevar"]["inputs"]}
        statevar_outputs = {item["id"]: item for item in opcodes_by_name["statevar"]["outputs"]}
        assert statevar_inputs["ain"]["signal_type"] == "a"
        assert statevar_inputs["xcf"]["accepted_signal_types"] == ["a", "k", "i"]
        assert statevar_inputs["xq"]["accepted_signal_types"] == ["a", "k", "i"]
        assert statevar_inputs["iosamps"]["required"] is False
        assert statevar_inputs["istor"]["required"] is False
        assert statevar_outputs["ahp"]["signal_type"] == "a"
        assert statevar_outputs["alp"]["signal_type"] == "a"
        assert statevar_outputs["abp"]["signal_type"] == "a"
        assert statevar_outputs["abr"]["signal_type"] == "a"

        skf_inputs = {item["id"]: item for item in opcodes_by_name["skf"]["inputs"]}
        skf_outputs = {item["id"]: item for item in opcodes_by_name["skf"]["outputs"]}
        assert skf_inputs["asig"]["signal_type"] == "a"
        assert skf_inputs["xcf"]["accepted_signal_types"] == ["a", "k", "i"]
        assert skf_inputs["xk"]["accepted_signal_types"] == ["a", "k", "i"]
        assert skf_inputs["ihp"]["required"] is False
        assert skf_inputs["istor"]["required"] is False
        assert skf_outputs["aout"]["signal_type"] == "a"

        platerev_inputs = {item["id"]: item for item in opcodes_by_name["platerev"]["inputs"]}
        platerev_outputs = {item["id"]: item for item in opcodes_by_name["platerev"]["outputs"]}
        assert opcodes_by_name["platerev"]["category"] == "reverb"
        assert platerev_inputs["itabexcite"]["signal_type"] == "i"
        assert platerev_inputs["itabouts"]["signal_type"] == "i"
        assert platerev_inputs["kbndry"]["signal_type"] == "k"
        assert platerev_inputs["aexcite1"]["signal_type"] == "a"
        assert platerev_inputs["aexcite2"]["required"] is False
        assert platerev_outputs["aleft"]["signal_type"] == "a"
        assert platerev_outputs["aright"]["signal_type"] == "a"

        reverb2_inputs = {item["id"]: item for item in opcodes_by_name["reverb2"]["inputs"]}
        assert "israte" not in reverb2_inputs
        assert reverb2_inputs["iskip"]["required"] is False

        downsamp_inputs = {item["id"]: item for item in opcodes_by_name["downsamp"]["inputs"]}
        downsamp_outputs = {item["id"]: item for item in opcodes_by_name["downsamp"]["outputs"]}
        assert downsamp_inputs["asig"]["signal_type"] == "a"
        assert downsamp_inputs["iwlen"]["required"] is False
        assert downsamp_outputs["kout"]["signal_type"] == "k"

        portk_inputs = {item["id"]: item for item in opcodes_by_name["portk"]["inputs"]}
        portk_outputs = {item["id"]: item for item in opcodes_by_name["portk"]["outputs"]}
        assert opcodes_by_name["portk"]["category"] == "modulation"
        assert portk_inputs["ksig"]["signal_type"] == "k"
        assert portk_inputs["ksig"]["accepted_signal_types"] == ["k", "i"]
        assert portk_inputs["khtim"]["default"] == 0.05
        assert portk_inputs["isig"]["required"] is False
        assert portk_outputs["kout"]["signal_type"] == "k"

        jitter_inputs = {item["id"]: item for item in opcodes_by_name["jitter"]["inputs"]}
        jitter_outputs = {item["id"]: item for item in opcodes_by_name["jitter"]["outputs"]}
        assert opcodes_by_name["jitter"]["category"] == "modulation"
        assert jitter_inputs["kamp"]["accepted_signal_types"] == ["k", "i"]
        assert jitter_inputs["kcpsmin"]["accepted_signal_types"] == ["k", "i"]
        assert jitter_inputs["kcpsmax"]["accepted_signal_types"] == ["k", "i"]
        assert jitter_outputs["kout"]["signal_type"] == "k"

        random_inputs = {item["id"]: item for item in opcodes_by_name["random"]["inputs"]}
        random_outputs = {item["id"]: item for item in opcodes_by_name["random"]["outputs"]}
        assert opcodes_by_name["random"]["category"] == "modulation"
        assert random_inputs["kmin"]["accepted_signal_types"] == ["k", "i"]
        assert random_inputs["kmax"]["accepted_signal_types"] == ["k", "i"]
        assert random_outputs["kout"]["signal_type"] == "k"

        randomh_inputs = {item["id"]: item for item in opcodes_by_name["randomh"]["inputs"]}
        randomh_outputs = {item["id"]: item for item in opcodes_by_name["randomh"]["outputs"]}
        assert opcodes_by_name["randomh"]["category"] == "modulation"
        assert randomh_inputs["kmin"]["accepted_signal_types"] == ["k", "i"]
        assert randomh_inputs["kmax"]["accepted_signal_types"] == ["k", "i"]
        assert randomh_inputs["kcps"]["accepted_signal_types"] == ["k", "i"]
        assert randomh_inputs["imode"]["required"] is False
        assert randomh_inputs["ifirstval"]["required"] is False
        assert randomh_outputs["kout"]["signal_type"] == "k"

        randomi_inputs = {item["id"]: item for item in opcodes_by_name["randomi"]["inputs"]}
        randomi_outputs = {item["id"]: item for item in opcodes_by_name["randomi"]["outputs"]}
        assert opcodes_by_name["randomi"]["category"] == "modulation"
        assert randomi_inputs["kmin"]["accepted_signal_types"] == ["k", "i"]
        assert randomi_inputs["kmax"]["accepted_signal_types"] == ["k", "i"]
        assert randomi_inputs["kcps"]["accepted_signal_types"] == ["k", "i"]
        assert randomi_inputs["imode"]["required"] is False
        assert randomi_inputs["ifirstval"]["required"] is False
        assert randomi_outputs["kout"]["signal_type"] == "k"

        release_inputs = opcodes_by_name["release"]["inputs"]
        release_outputs = {item["id"]: item for item in opcodes_by_name["release"]["outputs"]}
        assert opcodes_by_name["release"]["category"] == "modulation"
        assert release_inputs == []
        assert release_outputs["krel"]["signal_type"] == "k"

        resonx_inputs = {item["id"]: item for item in opcodes_by_name["resonx"]["inputs"]}
        resonx_outputs = {item["id"]: item for item in opcodes_by_name["resonx"]["outputs"]}
        assert opcodes_by_name["resonx"]["category"] == "filter"
        assert resonx_inputs["asig"]["signal_type"] == "a"
        assert resonx_inputs["xcf"]["accepted_signal_types"] == ["a", "k", "i"]
        assert resonx_inputs["xbw"]["accepted_signal_types"] == ["a", "k", "i"]
        assert resonx_inputs["inumlayer"]["required"] is False
        assert resonx_inputs["iscl"]["required"] is False
        assert resonx_inputs["iskip"]["required"] is False
        assert resonx_outputs["aout"]["signal_type"] == "a"

        vco2init_inputs = {item["id"]: item for item in opcodes_by_name["vco2init"]["inputs"]}
        vco2init_outputs = {item["id"]: item for item in opcodes_by_name["vco2init"]["outputs"]}
        assert opcodes_by_name["vco2init"]["category"] == "tables"
        assert vco2init_inputs["iwave"]["signal_type"] == "i"
        assert vco2init_inputs["ibasfn"]["required"] is False
        assert vco2init_inputs["ipmul"]["default"] == 1.05
        assert vco2init_inputs["isrcft"]["required"] is False
        assert vco2init_outputs["ifn"]["signal_type"] == "i"

        vcomb_inputs = {item["id"]: item for item in opcodes_by_name["vcomb"]["inputs"]}
        vcomb_outputs = {item["id"]: item for item in opcodes_by_name["vcomb"]["outputs"]}
        assert opcodes_by_name["vcomb"]["category"] == "delay"
        assert vcomb_inputs["asig"]["signal_type"] == "a"
        assert vcomb_inputs["xlpt"]["accepted_signal_types"] == ["a", "k", "i"]
        assert vcomb_inputs["iskip"]["required"] is False
        assert vcomb_inputs["insmps"]["required"] is False
        assert vcomb_outputs["aout"]["signal_type"] == "a"

        vdelayxs_inputs = {item["id"]: item for item in opcodes_by_name["vdelayxs"]["inputs"]}
        vdelayxs_outputs = {item["id"]: item for item in opcodes_by_name["vdelayxs"]["outputs"]}
        assert opcodes_by_name["vdelayxs"]["category"] == "delay"
        assert vdelayxs_inputs["asig"]["signal_type"] == "a"
        assert vdelayxs_inputs["asig2"]["signal_type"] == "a"
        assert vdelayxs_inputs["asig2"]["default"] == 0
        assert vdelayxs_inputs["adl"]["signal_type"] == "a"
        assert vdelayxs_inputs["adl"]["accepted_signal_types"] == ["a", "k", "i"]
        assert vdelayxs_inputs["imaxdel"]["signal_type"] == "i"
        assert vdelayxs_inputs["iws"]["signal_type"] == "i"
        assert vdelayxs_inputs["ist"]["required"] is False
        assert list(vdelayxs_outputs.keys()) == ["aout", "aout2"]
        assert vdelayxs_outputs["aout"]["signal_type"] == "a"
        assert vdelayxs_outputs["aout2"]["signal_type"] == "a"

        maxalloc_inputs = {item["id"]: item for item in opcodes_by_name["maxalloc"]["inputs"]}
        assert opcodes_by_name["maxalloc"]["category"] == "utility"
        assert list(maxalloc_inputs.keys()) == ["icount"]
        assert maxalloc_inputs["icount"]["signal_type"] == "i"
        assert maxalloc_inputs["icount"]["default"] == 8
        assert opcodes_by_name["maxalloc"]["outputs"] == []

        xtratim_inputs = {item["id"]: item for item in opcodes_by_name["xtratim"]["inputs"]}
        assert opcodes_by_name["xtratim"]["category"] == "utility"
        assert list(xtratim_inputs.keys()) == ["iextradur"]
        assert xtratim_inputs["iextradur"]["signal_type"] == "i"
        assert xtratim_inputs["iextradur"]["default"] == 0.2
        assert opcodes_by_name["xtratim"]["outputs"] == []

        wgpluck2_inputs = {item["id"]: item for item in opcodes_by_name["wgpluck2"]["inputs"]}
        wgpluck2_outputs = {item["id"]: item for item in opcodes_by_name["wgpluck2"]["outputs"]}
        assert opcodes_by_name["wgpluck2"]["category"] == "physical_modeling"
        assert wgpluck2_inputs["iplk"]["signal_type"] == "i"
        assert wgpluck2_inputs["kamp"]["signal_type"] == "k"
        assert wgpluck2_inputs["icps"]["signal_type"] == "i"
        assert wgpluck2_outputs["asig"]["signal_type"] == "a"

        sekere_inputs = {item["id"]: item for item in opcodes_by_name["sekere"]["inputs"]}
        sekere_outputs = {item["id"]: item for item in opcodes_by_name["sekere"]["outputs"]}
        assert opcodes_by_name["sekere"]["category"] == "physical_modeling"
        assert sekere_inputs["iamp"]["signal_type"] == "i"
        assert sekere_inputs["idettack"]["signal_type"] == "i"
        assert sekere_inputs["inum"]["required"] is False
        assert sekere_inputs["idamp"]["required"] is False
        assert sekere_inputs["imaxshake"]["required"] is False
        assert sekere_outputs["asig"]["signal_type"] == "a"

        sleighbells_inputs = {item["id"]: item for item in opcodes_by_name["sleighbells"]["inputs"]}
        sleighbells_outputs = {item["id"]: item for item in opcodes_by_name["sleighbells"]["outputs"]}
        assert opcodes_by_name["sleighbells"]["category"] == "physical_modeling"
        assert sleighbells_inputs["kamp"]["signal_type"] == "k"
        assert sleighbells_inputs["kamp"]["accepted_signal_types"] == ["k", "i"]
        assert sleighbells_inputs["idettack"]["signal_type"] == "i"
        assert sleighbells_inputs["inum"]["required"] is False
        assert sleighbells_inputs["idamp"]["required"] is False
        assert sleighbells_inputs["imaxshake"]["required"] is False
        assert sleighbells_inputs["ifreq"]["required"] is False
        assert sleighbells_inputs["ifreq1"]["required"] is False
        assert sleighbells_inputs["ifreq2"]["required"] is False
        assert sleighbells_outputs["asig"]["signal_type"] == "a"

        wgclar_inputs = {item["id"]: item for item in opcodes_by_name["wgclar"]["inputs"]}
        assert wgclar_inputs["kfreq"]["accepted_signal_types"] == ["a", "k", "i"]
        assert wgclar_inputs["iminfreq"]["required"] is False

        wgbow_inputs = {item["id"]: item for item in opcodes_by_name["wgbow"]["inputs"]}
        assert wgbow_inputs["kfreq"]["accepted_signal_types"] == ["a", "k", "i"]
        assert wgbow_inputs["ifn"]["required"] is False
        assert wgbow_inputs["iminfreq"]["required"] is False

        wgbowedbar_inputs = {item["id"]: item for item in opcodes_by_name["wgbowedbar"]["inputs"]}
        assert wgbowedbar_inputs["kfreq"]["accepted_signal_types"] == ["a", "k", "i"]
        assert wgbowedbar_inputs["const"]["required"] is False
        assert wgbowedbar_inputs["itvel"]["required"] is False
        assert wgbowedbar_inputs["ibowpos"]["required"] is False
        assert wgbowedbar_inputs["ilow"]["required"] is False

        oscil3_inputs = {item["id"]: item for item in opcodes_by_name["oscil3"]["inputs"]}
        oscil3_outputs = {item["id"]: item for item in opcodes_by_name["oscil3"]["outputs"]}
        assert opcodes_by_name["oscil3"]["category"] == "oscillator"
        assert oscil3_inputs["amp"]["accepted_signal_types"] == ["a", "k", "i"]
        assert oscil3_inputs["freq"]["accepted_signal_types"] == ["a", "k", "i"]
        assert oscil3_inputs["ifn"]["required"] is False
        assert oscil3_inputs["ifn"]["default"] == -1
        assert oscil3_inputs["iphs"]["required"] is False
        assert oscil3_outputs["asig"]["signal_type"] == "a"

        grain_inputs = {item["id"]: item for item in opcodes_by_name["grain"]["inputs"]}
        grain_outputs = {item["id"]: item for item in opcodes_by_name["grain"]["outputs"]}
        assert opcodes_by_name["grain"]["category"] == "oscillator"
        assert grain_inputs["xamp"]["accepted_signal_types"] == ["a", "k", "i"]
        assert grain_inputs["xpitch"]["accepted_signal_types"] == ["a", "k", "i"]
        assert grain_inputs["xdens"]["accepted_signal_types"] == ["a", "k", "i"]
        assert grain_inputs["i_max_grains"]["required"] is False
        assert grain_outputs["asig"]["signal_type"] == "a"

        grain2_inputs = {item["id"]: item for item in opcodes_by_name["grain2"]["inputs"]}
        grain2_outputs = {item["id"]: item for item in opcodes_by_name["grain2"]["outputs"]}
        assert opcodes_by_name["grain2"]["category"] == "oscillator"
        assert list(grain2_inputs.keys()) == [
            "kcps",
            "kfmd",
            "kgdur",
            "iovrlp",
            "kfn",
            "iwfn",
            "irpow",
            "iseed",
            "imode",
        ]
        assert grain2_inputs["kcps"]["accepted_signal_types"] == ["k", "i"]
        assert grain2_inputs["kcps"]["default"] == 220
        assert grain2_inputs["kfmd"]["accepted_signal_types"] == ["k", "i"]
        assert grain2_inputs["kgdur"]["accepted_signal_types"] == ["k", "i"]
        assert grain2_inputs["kfn"]["accepted_signal_types"] == ["k", "i"]
        assert grain2_inputs["irpow"]["default"] == 0
        assert grain2_inputs["irpow"]["required"] is False
        assert grain2_inputs["iseed"]["required"] is False
        assert grain2_inputs["imode"]["required"] is False
        assert grain2_outputs["asig"]["signal_type"] == "a"

        grain3_inputs = {item["id"]: item for item in opcodes_by_name["grain3"]["inputs"]}
        grain3_outputs = {item["id"]: item for item in opcodes_by_name["grain3"]["outputs"]}
        assert opcodes_by_name["grain3"]["category"] == "oscillator"
        assert list(grain3_inputs.keys()) == [
            "kcps",
            "kphs",
            "kfmd",
            "kpmd",
            "kgdur",
            "kdens",
            "imaxovr",
            "kfn",
            "iwfn",
            "kfrpow",
            "kprpow",
            "iseed",
            "imode",
        ]
        assert grain3_inputs["kcps"]["accepted_signal_types"] == ["k", "i"]
        assert grain3_inputs["kphs"]["accepted_signal_types"] == ["k", "i"]
        assert grain3_inputs["kfn"]["accepted_signal_types"] == ["k", "i"]
        assert grain3_inputs["kfrpow"]["accepted_signal_types"] == ["k", "i"]
        assert grain3_inputs["kprpow"]["accepted_signal_types"] == ["k", "i"]
        assert grain3_inputs["iseed"]["required"] is False
        assert grain3_inputs["imode"]["required"] is False
        assert grain3_outputs["asig"]["signal_type"] == "a"

        granule_inputs = {item["id"]: item for item in opcodes_by_name["granule"]["inputs"]}
        granule_outputs = {item["id"]: item for item in opcodes_by_name["granule"]["outputs"]}
        assert opcodes_by_name["granule"]["category"] == "oscillator"
        assert granule_inputs["xamp"]["accepted_signal_types"] == ["a", "k", "i"]
        assert granule_inputs["kgap"]["accepted_signal_types"] == ["k", "i"]
        assert granule_inputs["kgsize"]["accepted_signal_types"] == ["k", "i"]
        assert granule_inputs["ifnenv"]["required"] is False
        assert granule_outputs["asig"]["signal_type"] == "a"

        follow2_inputs = {item["id"]: item for item in opcodes_by_name["follow2"]["inputs"]}
        follow2_outputs = {item["id"]: item for item in opcodes_by_name["follow2"]["outputs"]}
        assert opcodes_by_name["follow2"]["category"] == "analysis"
        assert follow2_inputs["asig"]["signal_type"] == "a"
        assert follow2_inputs["katt"]["accepted_signal_types"] == ["k", "i"]
        assert follow2_inputs["krel"]["accepted_signal_types"] == ["k", "i"]
        assert follow2_outputs["aout"]["signal_type"] == "a"

        pinkish_inputs = {item["id"]: item for item in opcodes_by_name["pinkish"]["inputs"]}
        pinkish_outputs = {item["id"]: item for item in opcodes_by_name["pinkish"]["outputs"]}
        assert opcodes_by_name["pinkish"]["category"] == "noise"
        assert pinkish_inputs["xin"]["signal_type"] == "a"
        assert pinkish_inputs["imethod"]["required"] is False
        assert pinkish_outputs["aout"]["signal_type"] == "a"

        powershape_inputs = {item["id"]: item for item in opcodes_by_name["powershape"]["inputs"]}
        powershape_outputs = {item["id"]: item for item in opcodes_by_name["powershape"]["outputs"]}
        assert opcodes_by_name["powershape"]["category"] == "distortion"
        assert powershape_inputs["ain"]["signal_type"] == "a"
        assert powershape_inputs["kshapeamount"]["accepted_signal_types"] == ["k", "i"]
        assert powershape_inputs["ifullscale"]["required"] is False
        assert powershape_outputs["aout"]["signal_type"] == "a"

        pvsanal_inputs = {item["id"]: item for item in opcodes_by_name["pvsanal"]["inputs"]}
        pvsanal_outputs = {item["id"]: item for item in opcodes_by_name["pvsanal"]["outputs"]}
        assert opcodes_by_name["pvsanal"]["category"] == "spectral"
        assert pvsanal_inputs["ain"]["signal_type"] == "a"
        assert pvsanal_inputs["iformat"]["required"] is False
        assert pvsanal_inputs["iinit"]["required"] is False
        assert pvsanal_outputs["fsig"]["signal_type"] == "f"

        pvsynth_inputs = {item["id"]: item for item in opcodes_by_name["pvsynth"]["inputs"]}
        pvsynth_outputs = {item["id"]: item for item in opcodes_by_name["pvsynth"]["outputs"]}
        assert opcodes_by_name["pvsynth"]["category"] == "spectral"
        assert pvsynth_inputs["fsrc"]["signal_type"] == "f"
        assert pvsynth_inputs["iinit"]["required"] is False
        assert pvsynth_outputs["aout"]["signal_type"] == "a"

        pvsmorph_inputs = {item["id"]: item for item in opcodes_by_name["pvsmorph"]["inputs"]}
        pvsmorph_outputs = {item["id"]: item for item in opcodes_by_name["pvsmorph"]["outputs"]}
        assert pvsmorph_inputs["fsig1"]["signal_type"] == "f"
        assert pvsmorph_inputs["fsig2"]["signal_type"] == "f"
        assert pvsmorph_inputs["kampint"]["accepted_signal_types"] == ["k", "i"]
        assert pvsmorph_inputs["kfrqint"]["accepted_signal_types"] == ["k", "i"]
        assert pvsmorph_outputs["fsig"]["signal_type"] == "f"

        pvshift_inputs = {item["id"]: item for item in opcodes_by_name["pvshift"]["inputs"]}
        pvshift_outputs = {item["id"]: item for item in opcodes_by_name["pvshift"]["outputs"]}
        assert pvshift_inputs["fsigin"]["signal_type"] == "f"
        assert pvshift_inputs["kkeepform"]["required"] is False
        assert pvshift_inputs["kgain"]["required"] is False
        assert pvshift_inputs["kcoefs"]["required"] is False
        assert pvshift_outputs["fsig"]["signal_type"] == "f"

        pvsosc_inputs = {item["id"]: item for item in opcodes_by_name["pvsosc"]["inputs"]}
        pvsosc_outputs = {item["id"]: item for item in opcodes_by_name["pvsosc"]["outputs"]}
        assert pvsosc_inputs["kamp"]["accepted_signal_types"] == ["k", "i"]
        assert pvsosc_inputs["kfreq"]["accepted_signal_types"] == ["k", "i"]
        assert pvsosc_inputs["ioverlap"]["required"] is False
        assert pvsosc_outputs["fsig"]["signal_type"] == "f"

        pvsvoc_inputs = {item["id"]: item for item in opcodes_by_name["pvsvoc"]["inputs"]}
        pvsvoc_outputs = {item["id"]: item for item in opcodes_by_name["pvsvoc"]["outputs"]}
        assert pvsvoc_inputs["famp"]["signal_type"] == "f"
        assert pvsvoc_inputs["fexc"]["signal_type"] == "f"
        assert pvsvoc_inputs["kcoefs"]["required"] is False
        assert pvsvoc_outputs["fsig"]["signal_type"] == "f"

        pvswarp_inputs = {item["id"]: item for item in opcodes_by_name["pvswarp"]["inputs"]}
        pvswarp_outputs = {item["id"]: item for item in opcodes_by_name["pvswarp"]["outputs"]}
        assert pvswarp_inputs["fsigin"]["signal_type"] == "f"
        assert pvswarp_inputs["klowest"]["required"] is False
        assert pvswarp_inputs["kmeth"]["required"] is False
        assert pvswarp_inputs["kgain"]["required"] is False
        assert pvswarp_inputs["kcoefs"]["required"] is False
        assert pvswarp_outputs["fsig"]["signal_type"] == "f"

        pvsmooth_inputs = {item["id"]: item for item in opcodes_by_name["pvsmooth"]["inputs"]}
        pvsmooth_outputs = {item["id"]: item for item in opcodes_by_name["pvsmooth"]["outputs"]}
        assert pvsmooth_inputs["fsigin"]["signal_type"] == "f"
        assert pvsmooth_inputs["kacf"]["accepted_signal_types"] == ["k", "i"]
        assert pvsmooth_inputs["kfcf"]["accepted_signal_types"] == ["k", "i"]
        assert pvsmooth_outputs["fsig"]["signal_type"] == "f"


def test_compile_supports_additional_opcodes(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        patch_payload = {
            "name": "Additional Opcodes",
            "description": "compile coverage for expanded opcode set",
            "schema_version": 1,
            "graph": {
                "nodes": [
                    {"id": "n1", "opcode": "poscil3", "params": {"amp": 0.2, "freq": 220}, "position": {"x": 20, "y": 20}},
                    {"id": "n2", "opcode": "outs", "params": {}, "position": {"x": 200, "y": 20}},
                    {"id": "n3", "opcode": "lfo", "params": {"kamp": 0.4, "kcps": 3}, "position": {"x": 20, "y": 120}},
                    {"id": "n4", "opcode": "vibr", "params": {"amp": 0.01, "cps": 5, "ifn": 1}, "position": {"x": 20, "y": 170}},
                    {"id": "n5", "opcode": "vibrato", "params": {}, "position": {"x": 20, "y": 220}},
                    {"id": "n6", "opcode": "fmb3", "params": {}, "position": {"x": 20, "y": 270}},
                    {"id": "n7", "opcode": "fmbell", "params": {}, "position": {"x": 20, "y": 320}},
                    {"id": "n8", "opcode": "fmmetal", "params": {}, "position": {"x": 20, "y": 370}},
                    {"id": "n9", "opcode": "fmpercfl", "params": {}, "position": {"x": 20, "y": 420}},
                    {"id": "n10", "opcode": "fmrhode", "params": {}, "position": {"x": 20, "y": 470}},
                    {"id": "n11", "opcode": "fmvoice", "params": {}, "position": {"x": 20, "y": 520}},
                    {"id": "n12", "opcode": "fmwurlie", "params": {}, "position": {"x": 20, "y": 570}},
                    {"id": "n13", "opcode": "madsr", "params": {}, "position": {"x": 20, "y": 620}},
                    {"id": "n14", "opcode": "mxadsr", "params": {}, "position": {"x": 20, "y": 670}},
                    {"id": "n15", "opcode": "pinker", "params": {}, "position": {"x": 20, "y": 720}},
                    {"id": "n16", "opcode": "noise", "params": {}, "position": {"x": 20, "y": 770}},
                    {"id": "n17", "opcode": "pluck", "params": {}, "position": {"x": 20, "y": 820}},
                    {"id": "n18", "opcode": "wgflute", "params": {}, "position": {"x": 20, "y": 870}},
                    {"id": "n19", "opcode": "wguide2", "params": {"asig": 0}, "position": {"x": 20, "y": 920}},
                    {"id": "n20", "opcode": "pan2", "params": {"asig": 0}, "position": {"x": 20, "y": 970}},
                    {"id": "n21", "opcode": "vdelay3", "params": {"asig": 0}, "position": {"x": 20, "y": 1020}},
                    {"id": "n22", "opcode": "flanger", "params": {"asig": 0}, "position": {"x": 20, "y": 1070}},
                    {"id": "n23", "opcode": "comb", "params": {"asig": 0}, "position": {"x": 20, "y": 1120}},
                    {"id": "n24", "opcode": "reverb2", "params": {"asig": 0}, "position": {"x": 20, "y": 1170}},
                    {
                        "id": "n24a",
                        "opcode": "freeverb",
                        "params": {"ain_l": 0, "ain_r": 0},
                        "position": {"x": 20, "y": 1195},
                    },
                    {
                        "id": "n24b",
                        "opcode": "reverbsc",
                        "params": {"ain_l": 0, "ain_r": 0},
                        "position": {"x": 20, "y": 1220},
                    },
                    {"id": "n25", "opcode": "limit", "params": {"xin": 0}, "position": {"x": 20, "y": 1220}},
                    {"id": "n26", "opcode": "exciter", "params": {"asig": 0}, "position": {"x": 20, "y": 1270}},
                    {"id": "n27", "opcode": "delay", "params": {"asig": 0}, "position": {"x": 20, "y": 1320}},
                    {"id": "n28", "opcode": "delayk", "params": {"ksig": 0}, "position": {"x": 20, "y": 1370}},
                    {"id": "n29", "opcode": "delayr", "params": {}, "position": {"x": 20, "y": 1420}},
                    {"id": "n30", "opcode": "delayw", "params": {"asig": 0}, "position": {"x": 20, "y": 1470}},
                    {"id": "n31", "opcode": "deltap", "params": {}, "position": {"x": 20, "y": 1520}},
                    {"id": "n32", "opcode": "deltap3", "params": {}, "position": {"x": 20, "y": 1570}},
                    {"id": "n33", "opcode": "diode_ladder", "params": {"ain": 0}, "position": {"x": 20, "y": 1620}},
                    {"id": "n34", "opcode": "distort1", "params": {"asig": 0}, "position": {"x": 20, "y": 1670}},
                    {"id": "n35", "opcode": "dripwater", "params": {}, "position": {"x": 20, "y": 1720}},
                    {"id": "n36", "opcode": "foscili", "params": {}, "position": {"x": 20, "y": 1770}},
                    {"id": "n37", "opcode": "ftgenonce", "params": {}, "position": {"x": 20, "y": 1820}},
                    {"id": "n38", "opcode": "marimba", "params": {}, "position": {"x": 20, "y": 1870}},
                    {"id": "n39", "opcode": "moogladder2", "params": {"ain": 0}, "position": {"x": 20, "y": 1920}},
                    {"id": "n40", "opcode": "rezzy", "params": {"ain": 0}, "position": {"x": 20, "y": 1970}},
                    {"id": "n41", "opcode": "vdelayxs", "params": {"asig": 0}, "position": {"x": 20, "y": 2020}},
                    {"id": "n42", "opcode": "vclpf", "params": {"ain": 0}, "position": {"x": 20, "y": 2070}},
                    {"id": "n43", "opcode": "vco2", "params": {}, "position": {"x": 20, "y": 2120}},
                    {"id": "n44", "opcode": "dam", "params": {"ain": 0}, "position": {"x": 20, "y": 2170}},
                    {"id": "n45", "opcode": "gbuzz", "params": {}, "position": {"x": 20, "y": 2220}},
                    {"id": "n46", "opcode": "expseg", "params": {}, "position": {"x": 20, "y": 2270}},
                    {"id": "n47", "opcode": "expsega", "params": {}, "position": {"x": 20, "y": 2320}},
                    {"id": "n48", "opcode": "linseg", "params": {}, "position": {"x": 20, "y": 2370}},
                    {"id": "n49", "opcode": "linsegr", "params": {}, "position": {"x": 20, "y": 2420}},
                    {"id": "n49a", "opcode": "expon", "params": {}, "position": {"x": 20, "y": 2445}},
                    {"id": "n49b", "opcode": "expsegr", "params": {}, "position": {"x": 20, "y": 2470}},
                    {"id": "n49c", "opcode": "linenr", "params": {}, "position": {"x": 20, "y": 2495}},
                    {"id": "n49d", "opcode": "envlpxr", "params": {}, "position": {"x": 20, "y": 2520}},
                    {"id": "n49e", "opcode": "transegr", "params": {}, "position": {"x": 20, "y": 2545}},
                    {"id": "n50", "opcode": "butterlp", "params": {"asig": 0}, "position": {"x": 20, "y": 2470}},
                    {"id": "n51", "opcode": "butterbp", "params": {"asig": 0}, "position": {"x": 20, "y": 2520}},
                    {"id": "n52", "opcode": "butterhp", "params": {"asig": 0}, "position": {"x": 20, "y": 2570}},
                    {"id": "n53", "opcode": "butterbr", "params": {"asig": 0}, "position": {"x": 20, "y": 2620}},
                    {"id": "n54", "opcode": "tbvcf", "params": {"asig": 0}, "position": {"x": 20, "y": 2670}},
                    {"id": "n55", "opcode": "clip", "params": {"asig": 0}, "position": {"x": 20, "y": 2720}},
                    {"id": "n56", "opcode": "fof", "params": {}, "position": {"x": 20, "y": 2770}},
                    {"id": "n57", "opcode": "fof2", "params": {}, "position": {"x": 20, "y": 2820}},
                    {"id": "n58", "opcode": "fofilter", "params": {"ain": 0}, "position": {"x": 20, "y": 2870}},
                    {"id": "n58b", "opcode": "voice", "params": {}, "position": {"x": 20, "y": 2895}},
                    {"id": "n59", "opcode": "inletk", "params": {"sname": "k_bus"}, "position": {"x": 20, "y": 2920}},
                    {"id": "n60", "opcode": "inleta", "params": {"sname": "a_bus"}, "position": {"x": 20, "y": 2970}},
                    {
                        "id": "n61",
                        "opcode": "outletk",
                        "params": {"sname": "k_bus", "ksignal": 0},
                        "position": {"x": 20, "y": 3020},
                    },
                    {
                        "id": "n62",
                        "opcode": "outleta",
                        "params": {"sname": "a_bus", "asignal": 0},
                        "position": {"x": 20, "y": 3070},
                    },
                    {"id": "n63", "opcode": "rms", "params": {"asig": 0}, "position": {"x": 20, "y": 3120}},
                    {"id": "n64", "opcode": "samphold", "params": {}, "position": {"x": 20, "y": 3170}},
                    {
                        "id": "n65",
                        "opcode": "sfload",
                        "params": {},
                        "position": {"x": 20, "y": 3220},
                    },
                    {"id": "n66", "opcode": "sfplay3", "params": {"ipreindex": 0}, "position": {"x": 20, "y": 3270}},
                    {
                        "id": "n67",
                        "opcode": "sfinstr3",
                        "params": {"ifilhandle": 1, "instrnum": 0},
                        "position": {"x": 20, "y": 3320},
                    },
                    {"id": "n68", "opcode": "ampmidi", "params": {}, "position": {"x": 20, "y": 3370}},
                    {"id": "n69", "opcode": "ampmidicurve", "params": {}, "position": {"x": 20, "y": 3420}},
                    {"id": "n70", "opcode": "ampmidid", "params": {}, "position": {"x": 20, "y": 3470}},
                    {"id": "n71", "opcode": "notnum", "params": {}, "position": {"x": 20, "y": 3520}},
                    {
                        "id": "n72",
                        "opcode": "ntrpol",
                        "params": {"asig1": 0, "asig2": 0},
                        "position": {"x": 20, "y": 3570},
                    },
                    {"id": "n73", "opcode": "moog", "params": {}, "position": {"x": 20, "y": 3620}},
                    {"id": "n74", "opcode": "moogvcf", "params": {"asig": 0}, "position": {"x": 20, "y": 3670}},
                    {"id": "n75", "opcode": "upsamp", "params": {"ksig": 0}, "position": {"x": 20, "y": 3720}},
                    {"id": "n76", "opcode": "downsamp", "params": {"asig": 0}, "position": {"x": 20, "y": 3770}},
                    {"id": "n77", "opcode": "fold", "params": {"asig": 0}, "position": {"x": 20, "y": 3820}},
                    {"id": "n78", "opcode": "statevar", "params": {"ain": 0}, "position": {"x": 20, "y": 3870}},
                    {"id": "n79", "opcode": "skf", "params": {"asig": 0}, "position": {"x": 20, "y": 3920}},
                    {
                        "id": "n80",
                        "opcode": "platerev",
                        "params": {"itabexcite": 1, "itabouts": 1, "aexcite1": 0},
                        "position": {"x": 20, "y": 3970},
                    },
                    {"id": "n81", "opcode": "wgclar", "params": {}, "position": {"x": 20, "y": 4020}},
                    {"id": "n82", "opcode": "wgbow", "params": {}, "position": {"x": 20, "y": 4070}},
                    {"id": "n83", "opcode": "wgbowedbar", "params": {}, "position": {"x": 20, "y": 4120}},
                    {"id": "n84", "opcode": "wgpluck2", "params": {}, "position": {"x": 20, "y": 4170}},
                    {"id": "n85", "opcode": "portk", "params": {"ksig": 0, "khtim": 0.05}, "position": {"x": 20, "y": 4220}},
                    {"id": "n86", "opcode": "vosim", "params": {}, "position": {"x": 20, "y": 4270}},
                    {"id": "n87", "opcode": "vco2init", "params": {}, "position": {"x": 20, "y": 4320}},
                    {"id": "n88", "opcode": "vcomb", "params": {"asig": 0}, "position": {"x": 20, "y": 4370}},
                    {"id": "n89", "opcode": "maxalloc", "params": {"icount": 8}, "position": {"x": 20, "y": 4420}},
                    {"id": "n89a", "opcode": "xtratim", "params": {}, "position": {"x": 20, "y": 4445}},
                    {"id": "n90", "opcode": "oscil3", "params": {"amp": 0.2, "freq": 330}, "position": {"x": 20, "y": 4470}},
                    {"id": "n91", "opcode": "follow2", "params": {"asig": 0}, "position": {"x": 20, "y": 4520}},
                    {"id": "n92", "opcode": "pinkish", "params": {"xin": 0}, "position": {"x": 20, "y": 4570}},
                    {"id": "n93", "opcode": "powershape", "params": {"ain": 0}, "position": {"x": 20, "y": 4620}},
                    {"id": "n94", "opcode": "pvsanal", "params": {"ain": 0}, "position": {"x": 20, "y": 4670}},
                    {"id": "n95", "opcode": "pvsosc", "params": {}, "position": {"x": 20, "y": 4720}},
                    {"id": "n96", "opcode": "pvsmorph", "params": {"fsig1": 0, "fsig2": 0}, "position": {"x": 20, "y": 4770}},
                    {"id": "n97", "opcode": "pvsmooth", "params": {"fsigin": 0}, "position": {"x": 20, "y": 4820}},
                    {"id": "n98", "opcode": "pvshift", "params": {"fsigin": 0}, "position": {"x": 20, "y": 4870}},
                    {"id": "n99", "opcode": "pvswarp", "params": {"fsigin": 0}, "position": {"x": 20, "y": 4920}},
                    {"id": "n100", "opcode": "pvsvoc", "params": {"famp": 0, "fexc": 0}, "position": {"x": 20, "y": 4970}},
                    {"id": "n101", "opcode": "pvsynth", "params": {"fsrc": 0}, "position": {"x": 20, "y": 5020}},
                    {"id": "n102", "opcode": "jitter", "params": {}, "position": {"x": 20, "y": 5070}},
                    {"id": "n103", "opcode": "random", "params": {}, "position": {"x": 20, "y": 5120}},
                    {"id": "n104", "opcode": "randomh", "params": {}, "position": {"x": 20, "y": 5170}},
                    {"id": "n105", "opcode": "randomi", "params": {}, "position": {"x": 20, "y": 5220}},
                    {"id": "n106", "opcode": "resonx", "params": {"asig": 0}, "position": {"x": 20, "y": 5270}},
                    {"id": "n107", "opcode": "release", "params": {}, "position": {"x": 20, "y": 5320}},
                    {"id": "n108", "opcode": "sekere", "params": {}, "position": {"x": 20, "y": 5370}},
                    {"id": "n109", "opcode": "sleighbells", "params": {}, "position": {"x": 20, "y": 5420}},
                    {"id": "n110", "opcode": "grain", "params": {}, "position": {"x": 20, "y": 5470}},
                    {"id": "n111", "opcode": "grain2", "params": {}, "position": {"x": 20, "y": 5520}},
                    {"id": "n112", "opcode": "grain3", "params": {}, "position": {"x": 20, "y": 5570}},
                    {"id": "n113", "opcode": "granule", "params": {}, "position": {"x": 20, "y": 5620}},
                ],
                "connections": [
                    {"from_node_id": "n1", "from_port_id": "asig", "to_node_id": "n2", "to_port_id": "left"},
                    {"from_node_id": "n1", "from_port_id": "asig", "to_node_id": "n2", "to_port_id": "right"},
                ],
                "ui_layout": {
                    "sfload_nodes": {
                        "n65": {
                            "sampleAsset": {
                                "asset_id": "sfload-asset-1",
                                "original_name": "test.sf2",
                                "stored_name": "test.sf2",
                                "content_type": "audio/sf2",
                                "size_bytes": 8,
                            }
                        }
                    }
                },
                "engine_config": {"sr": 48000, "ksmps": 64, "nchnls": 2, "0dbfs": 1.0},
            },
        }

        asset_dir = tmp_path / "gen_audio_assets"
        asset_dir.mkdir(parents=True, exist_ok=True)
        (asset_dir / "test.sf2").write_bytes(b"sfbkfake")

        create_patch = client.post("/api/patches", json=patch_payload)
        assert create_patch.status_code == 201
        patch_id = create_patch.json()["id"]

        create_session = client.post("/api/sessions", json={"patch_id": patch_id})
        assert create_session.status_code == 201
        session_id = create_session.json()["session_id"]

        compile_response = client.post(f"/api/sessions/{session_id}/compile")
        assert compile_response.status_code == 200
        compiled_orc = compile_response.json()["orc"]

        assert "__VS_OPTIONAL_OMIT__" not in compiled_orc
        for opcode in [
            "poscil3",
            "lfo",
            "vibr",
            "vibrato",
            "fmb3",
            "fmbell",
            "fmmetal",
            "fmpercfl",
            "fmrhode",
            "fmvoice",
            "fmwurlie",
            "madsr",
            "mxadsr",
            "pinker",
            "noise",
            "pluck",
            "wgpluck2",
            "wgflute",
            "wgclar",
            "wgbow",
            "wgbowedbar",
            "wguide2",
            "pan2",
            "vdelay3",
            "delay",
            "delayk",
            "delayr",
            "delayw",
            "deltap",
            "deltap3",
            "vdelayxs",
            "flanger",
            "comb",
            "reverb2",
            "freeverb",
            "reverbsc",
            "limit",
            "dam",
            "exciter",
            "distort1",
            "diode_ladder",
            "foscili",
            "ftgenonce",
            "marimba",
            "moogladder2",
            "rezzy",
            "vclpf",
            "vco2",
            "vco2init",
            "vcomb",
            "dripwater",
            "gbuzz",
            "grain",
            "grain2",
            "grain3",
            "granule",
            "oscil3",
            "follow2",
            "pinkish",
            "powershape",
            "pvsanal",
            "pvsosc",
            "pvsmorph",
            "pvsmooth",
            "pvshift",
            "pvswarp",
            "pvsvoc",
            "pvsynth",
            "expseg",
            "expsega",
            "expsegr",
            "expon",
            "linseg",
            "linsegr",
            "linenr",
            "envlpxr",
            "transegr",
            "butterlp",
            "butterbp",
            "butterhp",
            "butterbr",
            "tbvcf",
            "statevar",
            "skf",
            "clip",
            "fof",
            "fof2",
            "fofilter",
            "vosim",
            "voice",
            "inletk",
            "inleta",
            "outletk",
            "outleta",
            "rms",
            "samphold",
            "jitter",
            "random",
            "randomh",
            "randomi",
            "release",
            "portk",
            "maxalloc",
            "xtratim",
            "sfload",
            "sfplay3",
            "sfinstr3",
            "ampmidi",
            "ampmidicurve",
            "ampmidid",
            "notnum",
            "ntrpol",
            "moog",
            "moogvcf",
            "resonx",
            "sekere",
            "sleighbells",
            "upsamp",
            "downsamp",
            "fold",
            "platerev",
        ]:
            assert opcode in compiled_orc
        assert any(" voice " in line for line in compiled_orc.splitlines())
        mxadsr_line = next(line.strip() for line in orc_code_lines(compiled_orc) if " mxadsr " in line)
        assert mxadsr_line.count(",") == 5
        flanger_line = next(line.strip() for line in orc_code_lines(compiled_orc) if " flanger " in line)
        assert ", a(" in flanger_line
        vdelayxs_line = next(line.strip() for line in orc_code_lines(compiled_orc) if " vdelayxs " in line)
        assert ", a(" in vdelayxs_line
        sfload_line = next(line for line in orc_code_lines(compiled_orc) if ' sfload "test.sf2"' in line)
        maxalloc_line = next(line for line in orc_code_lines(compiled_orc) if line.strip().startswith("maxalloc "))
        instr_line_index = compiled_orc.splitlines().index("instr 1")
        sfload_line_index = compiled_orc.splitlines().index(sfload_line)
        maxalloc_line_index = compiled_orc.splitlines().index(maxalloc_line)
        assert sfload_line.startswith("gi_")
        assert maxalloc_line.strip() == "maxalloc 1, 8"
        assert maxalloc_line_index < instr_line_index
        assert sfload_line_index < instr_line_index


def test_maxalloc_uses_assigned_instrument_number_in_multi_instrument_compile(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        patch_payload_a = {
            "name": "maxalloc instrument a",
            "description": "maxalloc should target assigned instrument number",
            "schema_version": 1,
            "graph": {
                "nodes": [
                    {"id": "n1", "opcode": "const_a", "params": {"value": 0.05}, "position": {"x": 20, "y": 20}},
                    {"id": "n2", "opcode": "outs", "params": {}, "position": {"x": 200, "y": 20}},
                    {"id": "n3", "opcode": "maxalloc", "params": {"icount": 3}, "position": {"x": 20, "y": 120}},
                ],
                "connections": [
                    {"from_node_id": "n1", "from_port_id": "aout", "to_node_id": "n2", "to_port_id": "left"},
                    {"from_node_id": "n1", "from_port_id": "aout", "to_node_id": "n2", "to_port_id": "right"},
                ],
                "ui_layout": {},
                "engine_config": {"sr": 48000, "ksmps": 64, "nchnls": 2, "0dbfs": 1.0},
            },
        }
        patch_payload_b = {
            **patch_payload_a,
            "name": "maxalloc instrument b",
            "graph": {
                **patch_payload_a["graph"],
                "nodes": [
                    {"id": "n1", "opcode": "const_a", "params": {"value": 0.05}, "position": {"x": 20, "y": 20}},
                    {"id": "n2", "opcode": "outs", "params": {}, "position": {"x": 200, "y": 20}},
                    {"id": "n3", "opcode": "maxalloc", "params": {"icount": 7}, "position": {"x": 20, "y": 120}},
                ],
            },
        }

        create_patch_a = client.post("/api/patches", json=patch_payload_a)
        create_patch_b = client.post("/api/patches", json=patch_payload_b)
        assert create_patch_a.status_code == 201
        assert create_patch_b.status_code == 201
        patch_id_a = create_patch_a.json()["id"]
        patch_id_b = create_patch_b.json()["id"]

        create_session = client.post(
            "/api/sessions",
            json={
                "instruments": [
                    {"patch_id": patch_id_a, "midi_channel": 1},
                    {"patch_id": patch_id_b, "midi_channel": 2},
                ]
            },
        )
        assert create_session.status_code == 201
        session_id = create_session.json()["session_id"]

        compile_response = client.post(f"/api/sessions/{session_id}/compile")
        assert compile_response.status_code == 200
        compiled_orc = compile_response.json()["orc"]

        maxalloc_lines = [line.strip() for line in compiled_orc.splitlines() if line.strip().startswith("maxalloc ")]
        instr_line_index = compiled_orc.splitlines().index("instr 1")
        maxalloc_line_index = min(
            compiled_orc.splitlines().index(line)
            for line in compiled_orc.splitlines()
            if line.strip().startswith("maxalloc ")
        )
        assert maxalloc_lines == ["maxalloc 1, 3", "maxalloc 2, 7"]
        assert maxalloc_line_index < instr_line_index


def test_maxalloc_accepts_connected_const_i_icount_source(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        patch_payload = {
            "name": "maxalloc const_i icount",
            "description": "maxalloc should accept connected const_i icount source",
            "schema_version": 1,
            "graph": {
                "nodes": [
                    {"id": "n1", "opcode": "const_i", "params": {"value": 4}, "position": {"x": 20, "y": 20}},
                    {"id": "n2", "opcode": "const_a", "params": {"value": 0.05}, "position": {"x": 20, "y": 120}},
                    {"id": "n3", "opcode": "outs", "params": {}, "position": {"x": 200, "y": 120}},
                    {"id": "n4", "opcode": "maxalloc", "params": {}, "position": {"x": 200, "y": 20}},
                ],
                "connections": [
                    {"from_node_id": "n1", "from_port_id": "iout", "to_node_id": "n4", "to_port_id": "icount"},
                    {"from_node_id": "n2", "from_port_id": "aout", "to_node_id": "n3", "to_port_id": "left"},
                    {"from_node_id": "n2", "from_port_id": "aout", "to_node_id": "n3", "to_port_id": "right"},
                ],
                "ui_layout": {},
                "engine_config": {"sr": 48000, "ksmps": 64, "nchnls": 2, "0dbfs": 1.0},
            },
        }

        create_patch = client.post("/api/patches", json=patch_payload)
        assert create_patch.status_code == 201
        patch_id = create_patch.json()["id"]

        create_session = client.post("/api/sessions", json={"patch_id": patch_id})
        assert create_session.status_code == 201
        session_id = create_session.json()["session_id"]

        compile_response = client.post(f"/api/sessions/{session_id}/compile")
        assert compile_response.status_code == 200
        compiled_orc = compile_response.json()["orc"]
        assert "maxalloc 1, 4" in compiled_orc


def test_maxalloc_rejects_connected_non_const_i_icount_source(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        patch_payload = {
            "name": "maxalloc invalid connected icount",
            "description": "maxalloc should reject non-const_i icount source",
            "schema_version": 1,
            "graph": {
                "nodes": [
                    {"id": "n1", "opcode": "notnum", "params": {}, "position": {"x": 20, "y": 20}},
                    {"id": "n2", "opcode": "const_a", "params": {"value": 0.05}, "position": {"x": 20, "y": 120}},
                    {"id": "n3", "opcode": "outs", "params": {}, "position": {"x": 200, "y": 120}},
                    {"id": "n4", "opcode": "maxalloc", "params": {}, "position": {"x": 200, "y": 20}},
                ],
                "connections": [
                    {"from_node_id": "n1", "from_port_id": "inote", "to_node_id": "n4", "to_port_id": "icount"},
                    {"from_node_id": "n2", "from_port_id": "aout", "to_node_id": "n3", "to_port_id": "left"},
                    {"from_node_id": "n2", "from_port_id": "aout", "to_node_id": "n3", "to_port_id": "right"},
                ],
                "ui_layout": {},
                "engine_config": {"sr": 48000, "ksmps": 64, "nchnls": 2, "0dbfs": 1.0},
            },
        }

        create_patch = client.post("/api/patches", json=patch_payload)
        assert create_patch.status_code == 201
        patch_id = create_patch.json()["id"]

        create_session = client.post("/api/sessions", json={"patch_id": patch_id})
        assert create_session.status_code == 201
        session_id = create_session.json()["session_id"]

        compile_response = client.post(f"/api/sessions/{session_id}/compile")
        assert compile_response.status_code == 422
        diagnostics = compile_response.json()["detail"]["diagnostics"]
        assert any("only accepts a direct const_i connection for icount" in item for item in diagnostics)


def test_mxadsr_supports_legacy_idrss_param_key(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        patch_payload = {
            "name": "mxadsr legacy idrss",
            "description": "uses legacy mxadsr release parameter key",
            "schema_version": 1,
            "graph": {
                "nodes": [
                    {"id": "n1", "opcode": "mxadsr", "params": {"idrss": 0.75}, "position": {"x": 20, "y": 20}},
                    {"id": "n2", "opcode": "poscil3", "params": {"amp": 0.2, "freq": 220}, "position": {"x": 20, "y": 120}},
                    {"id": "n3", "opcode": "outs", "params": {}, "position": {"x": 220, "y": 120}},
                ],
                "connections": [
                    {"from_node_id": "n2", "from_port_id": "asig", "to_node_id": "n3", "to_port_id": "left"},
                    {"from_node_id": "n2", "from_port_id": "asig", "to_node_id": "n3", "to_port_id": "right"},
                ],
                "ui_layout": {},
                "engine_config": {"sr": 48000, "ksmps": 64, "nchnls": 2, "0dbfs": 1.0},
            },
        }

        create_patch = client.post("/api/patches", json=patch_payload)
        assert create_patch.status_code == 201
        patch_id = create_patch.json()["id"]

        create_session = client.post("/api/sessions", json={"patch_id": patch_id})
        assert create_session.status_code == 201
        session_id = create_session.json()["session_id"]

        compile_response = client.post(f"/api/sessions/{session_id}/compile")
        assert compile_response.status_code == 200
        compiled_orc = compile_response.json()["orc"]

        mxadsr_line = next(line.strip() for line in orc_code_lines(compiled_orc) if " mxadsr " in line)
        assert mxadsr_line.endswith(", 0, 0.75")


def test_flanger_accepts_audio_delay_input_without_forced_cast(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        patch_payload = {
            "name": "flanger audio delay input",
            "description": "flanger should keep adel as audio when connected from an audio source",
            "schema_version": 1,
            "graph": {
                "nodes": [
                    {
                        "id": "n1",
                        "opcode": "poscil3",
                        "params": {"amp": 0.2, "freq": 220},
                        "position": {"x": 20, "y": 20},
                    },
                    {
                        "id": "n2",
                        "opcode": "poscil3",
                        "params": {"amp": 0.001, "freq": 0.25},
                        "position": {"x": 20, "y": 120},
                    },
                    {
                        "id": "n3",
                        "opcode": "flanger",
                        "params": {"kfeedback": 0.3},
                        "position": {"x": 220, "y": 70},
                    },
                    {"id": "n4", "opcode": "outs", "params": {}, "position": {"x": 420, "y": 70}},
                ],
                "connections": [
                    {"from_node_id": "n1", "from_port_id": "asig", "to_node_id": "n3", "to_port_id": "asig"},
                    {"from_node_id": "n2", "from_port_id": "asig", "to_node_id": "n3", "to_port_id": "adel"},
                    {"from_node_id": "n3", "from_port_id": "aout", "to_node_id": "n4", "to_port_id": "left"},
                    {"from_node_id": "n3", "from_port_id": "aout", "to_node_id": "n4", "to_port_id": "right"},
                ],
                "ui_layout": {},
                "engine_config": {"sr": 48000, "ksmps": 64, "nchnls": 2, "0dbfs": 1.0},
            },
        }

        create_patch = client.post("/api/patches", json=patch_payload)
        assert create_patch.status_code == 201
        patch_id = create_patch.json()["id"]

        create_session = client.post("/api/sessions", json={"patch_id": patch_id})
        assert create_session.status_code == 201
        session_id = create_session.json()["session_id"]

        compile_response = client.post(f"/api/sessions/{session_id}/compile")
        assert compile_response.status_code == 200
        compiled_orc = compile_response.json()["orc"]

        flanger_line = next(line.strip() for line in orc_code_lines(compiled_orc) if " flanger " in line)
        assert "a(a_" not in flanger_line


def test_vdelayxs_accepts_init_delay_input_with_audio_cast(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        patch_payload = {
            "name": "vdelayxs init delay input",
            "description": "vdelayxs should accept init-rate delay input and cast it to audio",
            "schema_version": 1,
            "graph": {
                "nodes": [
                    {
                        "id": "n1",
                        "opcode": "poscil3",
                        "params": {"amp": 0.2, "freq": 220},
                        "position": {"x": 20, "y": 20},
                    },
                    {"id": "n2", "opcode": "const_i", "params": {"value": 0.03}, "position": {"x": 20, "y": 120}},
                    {
                        "id": "n3",
                        "opcode": "vdelayxs",
                        "params": {"imaxdel": 1, "iws": 1024},
                        "position": {"x": 220, "y": 70},
                    },
                    {"id": "n4", "opcode": "outs", "params": {}, "position": {"x": 420, "y": 70}},
                ],
                "connections": [
                    {"from_node_id": "n1", "from_port_id": "asig", "to_node_id": "n3", "to_port_id": "asig"},
                    {"from_node_id": "n2", "from_port_id": "iout", "to_node_id": "n3", "to_port_id": "adl"},
                    {"from_node_id": "n3", "from_port_id": "aout", "to_node_id": "n4", "to_port_id": "left"},
                    {"from_node_id": "n3", "from_port_id": "aout2", "to_node_id": "n4", "to_port_id": "right"},
                ],
                "ui_layout": {},
                "engine_config": {"sr": 48000, "ksmps": 64, "nchnls": 2, "0dbfs": 1.0},
            },
        }

        create_patch = client.post("/api/patches", json=patch_payload)
        assert create_patch.status_code == 201
        patch_id = create_patch.json()["id"]

        create_session = client.post("/api/sessions", json={"patch_id": patch_id})
        assert create_session.status_code == 201
        session_id = create_session.json()["session_id"]

        compile_response = client.post(f"/api/sessions/{session_id}/compile")
        assert compile_response.status_code == 200
        compiled_orc = compile_response.json()["orc"]

        vdelayxs_line = next(line.strip() for line in orc_code_lines(compiled_orc) if " vdelayxs " in line)
        assert "a(i_" in vdelayxs_line


def test_reverb2_compiles_with_iskip_without_optional_gap(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        patch_payload = {
            "name": "Reverb2 SkipInit",
            "description": "reverb2 should accept iskip as the only optional arg",
            "schema_version": 1,
            "graph": {
                "nodes": [
                    {"id": "n1", "opcode": "reverb2", "params": {"asig": 0, "iskip": 1}, "position": {"x": 20, "y": 20}},
                    {"id": "n2", "opcode": "outs", "params": {}, "position": {"x": 220, "y": 20}},
                ],
                "connections": [
                    {"from_node_id": "n1", "from_port_id": "aout", "to_node_id": "n2", "to_port_id": "left"},
                    {"from_node_id": "n1", "from_port_id": "aout", "to_node_id": "n2", "to_port_id": "right"},
                ],
                "ui_layout": {},
                "engine_config": {"sr": 48000, "ksmps": 64, "nchnls": 2, "0dbfs": 1.0},
            },
        }

        create_patch = client.post("/api/patches", json=patch_payload)
        assert create_patch.status_code == 201
        patch_id = create_patch.json()["id"]

        create_session = client.post("/api/sessions", json={"patch_id": patch_id})
        assert create_session.status_code == 201
        session_id = create_session.json()["session_id"]

        compile_response = client.post(f"/api/sessions/{session_id}/compile")
        assert compile_response.status_code == 200
        compiled_orc = compile_response.json()["orc"]

        reverb2_line = next(line.strip() for line in orc_code_lines(compiled_orc) if " reverb2 " in line)
        assert reverb2_line.endswith("reverb2 0, 1.5, 0.5, 1")


def test_sfload_uploaded_asset_uses_relative_stored_name(tmp_path: Path) -> None:
    asset_dir = tmp_path / "gen_audio_assets"
    asset_dir.mkdir(parents=True, exist_ok=True)
    stored_name = "uploaded.sf2"
    (asset_dir / stored_name).write_bytes(b"sfbkfake")

    with _client(tmp_path) as client:
        patch_payload = {
            "name": "Uploaded sfload Asset",
            "description": "sfload should compile uploaded assets with relative path",
            "schema_version": 1,
            "graph": {
                "nodes": [
                    {"id": "n1", "opcode": "const_a", "params": {"value": 0.05}, "position": {"x": 20, "y": 20}},
                    {"id": "n2", "opcode": "outs", "params": {}, "position": {"x": 200, "y": 20}},
                    {"id": "n3", "opcode": "sfload", "params": {}, "position": {"x": 20, "y": 120}},
                ],
                "connections": [
                    {"from_node_id": "n1", "from_port_id": "aout", "to_node_id": "n2", "to_port_id": "left"},
                    {"from_node_id": "n1", "from_port_id": "aout", "to_node_id": "n2", "to_port_id": "right"},
                ],
                "ui_layout": {
                    "sfload_nodes": {
                        "n3": {
                            "sampleAsset": {
                                "asset_id": "sf2-asset-1",
                                "original_name": "bank.sf2",
                                "stored_name": stored_name,
                                "content_type": "audio/sf2",
                                "size_bytes": 8,
                            }
                        }
                    }
                },
                "engine_config": {"sr": 48000, "ksmps": 64, "nchnls": 2, "0dbfs": 1.0},
            },
        }

        create_patch = client.post("/api/patches", json=patch_payload)
        assert create_patch.status_code == 201
        patch_id = create_patch.json()["id"]

        create_session = client.post("/api/sessions", json={"patch_id": patch_id})
        assert create_session.status_code == 201
        session_id = create_session.json()["session_id"]

        compile_response = client.post(f"/api/sessions/{session_id}/compile")
        assert compile_response.status_code == 200
        compiled_orc = compile_response.json()["orc"]

        sfload_line = next(line for line in orc_code_lines(compiled_orc) if ' sfload "' in line)
        assert f' sfload "{stored_name}"' in sfload_line
        assert str(asset_dir) not in compiled_orc


def test_multi_instrument_session_compiles_distinct_channel_mappings(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        patch_payload = {
            "name": "Channel Instrument",
            "description": "minimal compile graph",
            "schema_version": 1,
            "graph": {
                "nodes": [
                    {"id": "n1", "opcode": "const_a", "params": {"value": 0.05}, "position": {"x": 20, "y": 20}},
                    {"id": "n2", "opcode": "outs", "params": {}, "position": {"x": 200, "y": 20}},
                ],
                "connections": [
                    {"from_node_id": "n1", "from_port_id": "aout", "to_node_id": "n2", "to_port_id": "left"},
                    {"from_node_id": "n1", "from_port_id": "aout", "to_node_id": "n2", "to_port_id": "right"},
                ],
                "ui_layout": {},
                "engine_config": {"sr": 48000, "ksmps": 64, "nchnls": 2, "0dbfs": 1.0},
            },
        }

        patch_a = client.post("/api/patches", json={**patch_payload, "name": "Instrument A"})
        patch_b = client.post("/api/patches", json={**patch_payload, "name": "Instrument B"})
        assert patch_a.status_code == 201
        assert patch_b.status_code == 201

        patch_a_id = patch_a.json()["id"]
        patch_b_id = patch_b.json()["id"]

        create_session = client.post(
            "/api/sessions",
            json={
                "instruments": [
                    {"patch_id": patch_a_id, "midi_channel": 1},
                    {"patch_id": patch_b_id, "midi_channel": 2},
                ]
            },
        )
        assert create_session.status_code == 201

        response_body = create_session.json()
        assert response_body["patch_id"] == patch_a_id
        assert len(response_body["instruments"]) == 2

        session_id = response_body["session_id"]
        compile_response = client.post(f"/api/sessions/{session_id}/compile")
        assert compile_response.status_code == 200

        compiled_orc = compile_response.json()["orc"]
        assert "massign 0, 0" in compiled_orc
        assert "massign 1, 1" in compiled_orc
        assert "massign 2, 2" in compiled_orc
        assert "instr 1" in compiled_orc
        assert "instr 2" in compiled_orc


def test_always_on_effect_session_compiles_audio_route_matrix(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        source = client.post("/api/patches", json=_audio_source_patch_payload(name="Dry Source"))
        effect = client.post("/api/patches", json=_always_on_effect_patch_payload(name="Stereo Effect"))
        assert source.status_code == 201
        assert effect.status_code == 201

        create_session = client.post(
            "/api/sessions",
            json={
                "instruments": [
                    {"id": "src", "patch_id": source.json()["id"], "midi_channel": 1},
                    {
                        "id": "fx",
                        "patch_id": effect.json()["id"],
                        "midi_channel": 0,
                        "effect_routes": [{"source_id": "src", "channel": "left"}],
                    },
                ]
            },
        )
        assert create_session.status_code == 201
        session_body = create_session.json()
        assert session_body["instruments"][0]["midi_channel"] == 1
        assert session_body["instruments"][1]["midi_channel"] == 0
        assert session_body["instruments"][1]["effect_routes"] == [{"source_id": "src", "channel": "left"}]

        compile_response = client.post(f"/api/sessions/{session_body['session_id']}/compile")
        assert compile_response.status_code == 200

        compiled_orc = compile_response.json()["orc"]
        assert 'instr vcs_instr_1' in compiled_orc
        assert 'instr vcs_instr_2' in compiled_orc
        assert 'massign 1, "vcs_instr_1"' in compiled_orc
        assert 'massign 0, "vcs_instr_2"' not in compiled_orc
        assert 'connect "vcs_instr_1", "left", "vcs_instr_2", "left"' in compiled_orc
        assert 'connect "vcs_instr_1", "right", "vcs_instr_2", "right"' not in compiled_orc
        assert 'alwayson "vcs_instr_2"' in compiled_orc


def test_always_on_effect_session_routes_connected_const_s_port_names(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        source = client.post(
            "/api/patches",
            json=_audio_source_patch_payload(name="Connected Dry Source", connected_snames=True),
        )
        effect = client.post(
            "/api/patches",
            json=_always_on_effect_patch_payload(name="Connected Stereo Effect", connected_snames=True),
        )
        assert source.status_code == 201
        assert effect.status_code == 201

        create_session = client.post(
            "/api/sessions",
            json={
                "instruments": [
                    {"id": "src", "patch_id": source.json()["id"], "midi_channel": 1},
                    {
                        "id": "fx",
                        "patch_id": effect.json()["id"],
                        "midi_channel": 0,
                        "effect_routes": [{"source_id": "src", "channel": "right"}],
                    },
                ]
            },
        )
        assert create_session.status_code == 201

        compile_response = client.post(f"/api/sessions/{create_session.json()['session_id']}/compile")
        assert compile_response.status_code == 200

        compiled_orc = compile_response.json()["orc"]
        assert 'connect "vcs_instr_1", "right", "vcs_instr_2", "right"' in compiled_orc
        assert 'alwayson "vcs_instr_2"' in compiled_orc


def test_always_on_effect_session_routes_unmatched_source_outlet_names_to_stereo_inlets(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        source = client.post(
            "/api/patches",
            json=_audio_source_patch_payload_with_outlet_names(
                name="Dry Lillian-Style Source",
                left_name="dryl",
                right_name="dryr",
            ),
        )
        effect = client.post("/api/patches", json=_always_on_effect_patch_payload(name="Stereo Effect"))
        assert source.status_code == 201
        assert effect.status_code == 201

        listed = client.get("/api/patches").json()
        listed_source = next(patch for patch in listed if patch["id"] == source.json()["id"])
        assert listed_source["audio_outlet_names"] == ["dryl", "dryr"]

        create_session = client.post(
            "/api/sessions",
            json={
                "instruments": [
                    {"id": "src", "patch_id": source.json()["id"], "midi_channel": 1},
                    {
                        "id": "fx",
                        "patch_id": effect.json()["id"],
                        "midi_channel": 0,
                        "effect_routes": [
                            {"source_id": "src", "channel": "dryl"},
                            {"source_id": "src", "channel": "dryr"},
                        ],
                    },
                ]
            },
        )
        assert create_session.status_code == 201

        compile_response = client.post(f"/api/sessions/{create_session.json()['session_id']}/compile")
        assert compile_response.status_code == 200

        compiled_orc = compile_response.json()["orc"]
        assert 'connect "vcs_instr_1", "dryl", "vcs_instr_2", "left"' in compiled_orc
        assert 'connect "vcs_instr_1", "dryr", "vcs_instr_2", "right"' in compiled_orc


def test_always_on_effect_session_preserves_outleta_input_formulas(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        source_payload = _audio_source_patch_payload_with_outlet_names(
            name="Wet Send Source",
            left_name="sendl",
            right_name="sendr",
        )
        source_payload["graph"]["nodes"].extend(
            [
                {
                    "id": "dry_l",
                    "opcode": "outleta",
                    "params": {"sname": "dryl"},
                    "position": {"x": 200, "y": 180},
                },
                {
                    "id": "dry_r",
                    "opcode": "outleta",
                    "params": {"sname": "dryr"},
                    "position": {"x": 200, "y": 260},
                },
            ]
        )
        source_payload["graph"]["connections"].extend(
            [
                {"from_node_id": "sig", "from_port_id": "aout", "to_node_id": "dry_l", "to_port_id": "asignal"},
                {"from_node_id": "sig", "from_port_id": "aout", "to_node_id": "dry_r", "to_port_id": "asignal"},
            ]
        )
        source_payload["graph"]["ui_layout"] = {
            "input_formulas": {
                "out_l::asignal": {
                    "expression": "0.00005*in1",
                    "inputs": [{"token": "in1", "from_node_id": "sig", "from_port_id": "aout"}],
                },
                "out_r::asignal": {
                    "expression": "0.00005*in1",
                    "inputs": [{"token": "in1", "from_node_id": "sig", "from_port_id": "aout"}],
                },
            }
        }

        source = client.post("/api/patches", json=source_payload)
        effect = client.post("/api/patches", json=_always_on_effect_patch_payload(name="Stereo Reverb"))
        assert source.status_code == 201
        assert effect.status_code == 201

        create_session = client.post(
            "/api/sessions",
            json={
                "instruments": [
                    {"id": "src", "patch_id": source.json()["id"], "midi_channel": 1},
                    {
                        "id": "fx",
                        "patch_id": effect.json()["id"],
                        "midi_channel": 0,
                        "effect_source_ids": ["src"],
                        "effect_routes": [
                            {"source_id": "src", "channel": "sendl"},
                            {"source_id": "src", "channel": "sendr"},
                        ],
                    },
                ]
            },
        )
        assert create_session.status_code == 201

        compile_response = client.post(f"/api/sessions/{create_session.json()['session_id']}/compile")
        assert compile_response.status_code == 200

        compiled_orc = compile_response.json()["orc"]
        assert 'connect "vcs_instr_1", "sendl", "vcs_instr_2", "left"' in compiled_orc
        assert 'connect "vcs_instr_1", "sendr", "vcs_instr_2", "right"' in compiled_orc
        assert 'connect "vcs_instr_1", "dryl", "vcs_instr_2", "left"' not in compiled_orc
        assert 'connect "vcs_instr_1", "dryr", "vcs_instr_2", "right"' not in compiled_orc
        assert "a_out_l_asignal_2 = (0.00005 * a_sig_aout_1)" in compiled_orc
        assert "a_out_r_asignal_3 = (0.00005 * a_sig_aout_1)" in compiled_orc
        assert 'outleta "sendl", a_out_l_asignal_2' in compiled_orc
        assert 'outleta "sendr", a_out_r_asignal_3' in compiled_orc


def test_always_on_effect_session_compiles_cascaded_audio_routes(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        source = client.post("/api/patches", json=_audio_outlet_only_source_patch_payload(name="Dry Source"))
        reverb = client.post("/api/patches", json=_always_on_effect_with_outlets_patch_payload(name="Routable Reverb"))
        compressor = client.post("/api/patches", json=_always_on_effect_patch_payload(name="Final Compressor"))
        assert source.status_code == 201
        assert reverb.status_code == 201
        assert compressor.status_code == 201

        create_session = client.post(
            "/api/sessions",
            json={
                "instruments": [
                    {"id": "src", "patch_id": source.json()["id"], "midi_channel": 1},
                    {
                        "id": "rvb",
                        "patch_id": reverb.json()["id"],
                        "midi_channel": 0,
                        "effect_routes": [{"source_id": "src", "channel": "left"}],
                    },
                    {
                        "id": "cmp",
                        "patch_id": compressor.json()["id"],
                        "midi_channel": 0,
                        "effect_routes": [{"source_id": "rvb", "channel": "left"}],
                    },
                ]
            },
        )
        assert create_session.status_code == 201

        compile_response = client.post(f"/api/sessions/{create_session.json()['session_id']}/compile")
        assert compile_response.status_code == 200

        compiled_orc = compile_response.json()["orc"]
        assert 'connect "vcs_instr_1", "left", "vcs_instr_2", "left"' in compiled_orc
        assert 'connect "vcs_instr_2", "left", "vcs_instr_3", "left"' in compiled_orc
        assert 'alwayson "vcs_instr_2"' in compiled_orc
        assert 'alwayson "vcs_instr_3"' in compiled_orc


def test_always_on_effect_session_rejects_audio_route_loop(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        effect_a = client.post(
            "/api/patches",
            json=_always_on_effect_with_outlets_patch_payload(name="Effect A"),
        )
        effect_b = client.post(
            "/api/patches",
            json=_always_on_effect_with_outlets_patch_payload(name="Effect B"),
        )
        assert effect_a.status_code == 201
        assert effect_b.status_code == 201

        create_session = client.post(
            "/api/sessions",
            json={
                "instruments": [
                    {
                        "id": "fx-a",
                        "patch_id": effect_a.json()["id"],
                        "midi_channel": 0,
                        "effect_routes": [{"source_id": "fx-b", "channel": "left"}],
                    },
                    {
                        "id": "fx-b",
                        "patch_id": effect_b.json()["id"],
                        "midi_channel": 0,
                        "effect_routes": [{"source_id": "fx-a", "channel": "left"}],
                    },
                ]
            },
        )
        assert create_session.status_code == 422
        diagnostics = create_session.json()["detail"]["diagnostics"]
        assert "Effect routing would create an audio feedback loop." in diagnostics
        feedback, = create_session.json()["detail"]["audioDiagnostics"]
        assert "fx-a" in feedback["instanceIds"]
        assert "fx-b" in feedback["instanceIds"]
        assert all(step["source"]["ports"] == ["left"] for step in feedback["routingPath"])
        assert "Effect A" in diagnostics[1]
        assert "Effect B" in diagnostics[1]
        assert client.get("/api/sessions").json() == []


def test_always_on_effect_session_rejects_indirect_audio_route_loop(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        effect_a = client.post("/api/patches", json=_always_on_effect_with_outlets_patch_payload(name="Effect A"))
        effect_b = client.post("/api/patches", json=_always_on_effect_with_outlets_patch_payload(name="Effect B"))
        effect_c = client.post("/api/patches", json=_always_on_effect_with_outlets_patch_payload(name="Effect C"))
        assert effect_a.status_code == 201
        assert effect_b.status_code == 201
        assert effect_c.status_code == 201

        create_session = client.post(
            "/api/sessions",
            json={
                "instruments": [
                    {
                        "id": "fx-a",
                        "patch_id": effect_a.json()["id"],
                        "midi_channel": 0,
                        "effect_routes": [{"source_id": "fx-c", "channel": "left"}],
                    },
                    {
                        "id": "fx-b",
                        "patch_id": effect_b.json()["id"],
                        "midi_channel": 0,
                        "effect_routes": [{"source_id": "fx-a", "channel": "left"}],
                    },
                    {
                        "id": "fx-c",
                        "patch_id": effect_c.json()["id"],
                        "midi_channel": 0,
                        "effect_routes": [{"source_id": "fx-b", "channel": "left"}],
                    },
                ]
            },
        )
        assert create_session.status_code == 422
        diagnostics = create_session.json()["detail"]["diagnostics"]
        assert "Effect routing would create an audio feedback loop." in diagnostics
        feedback, = create_session.json()["detail"]["audioDiagnostics"]
        assert "fx-a" in feedback["instanceIds"]
        assert "fx-b" in feedback["instanceIds"]
        assert all(step["source"]["ports"] == ["left"] for step in feedback["routingPath"])
        assert "Effect A" in diagnostics[1]
        assert "Effect B" in diagnostics[1]
        assert client.get("/api/sessions").json() == []


def test_validate_session_instruments_resolves_audio_route_ports(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        source = client.post(
            "/api/patches",
            json=_audio_outlet_only_source_patch_payload(name="Stereo Source"),
        )
        effect = client.post(
            "/api/patches",
            json=_always_on_effect_with_outlets_patch_payload(name="Stereo Effect"),
        )
        assert source.status_code == 201
        assert effect.status_code == 201

        validation = client.post(
            "/api/sessions/validate-instruments",
            json={
                "instruments": [
                    {
                        "id": "source",
                        "patch_id": source.json()["id"],
                        "midi_channel": 1,
                    },
                    {
                        "id": "effect",
                        "patch_id": effect.json()["id"],
                        "midi_channel": 12,
                        "effect_routes": [
                            {"source_id": "source", "channel": "right"},
                        ],
                    },
                ]
            },
        )

        assert validation.status_code == 200
        payload = validation.json()
        assert payload["valid"] is True
        assert payload["instruments"][1]["midi_channel"] == 0
        assert payload["instruments"][1]["effect_source_ids"] == ["source"]
        assert payload["resolved_routes"] == [
            {
                "source_id": "source",
                "source_outlet": "right",
                "target_id": "effect",
                "target_inlet": "right",
            }
        ]


def test_validate_session_instruments_rejects_unknown_source_outlet(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        source = client.post(
            "/api/patches",
            json=_audio_outlet_only_source_patch_payload(name="Stereo Source"),
        )
        effect = client.post(
            "/api/patches",
            json=_always_on_effect_with_outlets_patch_payload(name="Stereo Effect"),
        )
        assert source.status_code == 201
        assert effect.status_code == 201

        validation = client.post(
            "/api/sessions/validate-instruments",
            json={
                "instruments": [
                    {
                        "id": "source",
                        "patch_id": source.json()["id"],
                        "midi_channel": 1,
                    },
                    {
                        "id": "effect",
                        "patch_id": effect.json()["id"],
                        "midi_channel": 0,
                        "effect_routes": [
                            {"source_id": "source", "channel": "missing"},
                        ],
                    },
                ]
            },
        )

        assert validation.status_code == 422
        diagnostics = validation.json()["detail"]["diagnostics"]
        assert any("has no outleta port named 'missing'" in diagnostic for diagnostic in diagnostics)


def test_validate_session_instruments_rejects_blank_route_fields(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        effect = client.post(
            "/api/patches",
            json=_always_on_effect_with_outlets_patch_payload(name="Stereo Effect"),
        )
        assert effect.status_code == 201

        validation = client.post(
            "/api/sessions/validate-instruments",
            json={
                "instruments": [
                    {
                        "id": "effect",
                        "patch_id": effect.json()["id"],
                        "midi_channel": 0,
                        "effect_routes": [
                            {"source_id": " ", "channel": "left"},
                        ],
                    },
                ]
            },
        )

        assert validation.status_code == 422
        assert validation.json()["detail"]["diagnostics"] == [
            "Effect route target 'effect' contains an empty source assignment id."
        ]


def test_multi_instrument_compile_deduplicates_sfload_for_same_file(tmp_path: Path) -> None:
    asset_dir = tmp_path / "gen_audio_assets"
    asset_dir.mkdir(parents=True, exist_ok=True)
    stored_name = "shared.sf2"
    (asset_dir / stored_name).write_bytes(b"sfbkshared")

    with _client(tmp_path) as client:
        patch_payload = {
            "name": "Shared SoundFont",
            "description": "dedupe sfload across instruments",
            "schema_version": 1,
            "graph": {
                "nodes": [
                    {"id": "n1", "opcode": "const_a", "params": {"value": 0.05}, "position": {"x": 20, "y": 20}},
                    {"id": "n2", "opcode": "outs", "params": {}, "position": {"x": 200, "y": 20}},
                    {"id": "n3", "opcode": "sfload", "params": {}, "position": {"x": 20, "y": 120}},
                ],
                "connections": [
                    {"from_node_id": "n1", "from_port_id": "aout", "to_node_id": "n2", "to_port_id": "left"},
                    {"from_node_id": "n1", "from_port_id": "aout", "to_node_id": "n2", "to_port_id": "right"},
                ],
                "ui_layout": {
                    "sfload_nodes": {
                        "n3": {
                            "sampleAsset": {
                                "asset_id": "sfload-asset-1",
                                "original_name": "shared.sf2",
                                "stored_name": stored_name,
                                "content_type": "audio/sf2",
                                "size_bytes": 10,
                            }
                        }
                    }
                },
                "engine_config": {"sr": 48000, "ksmps": 64, "nchnls": 2, "0dbfs": 1.0},
            },
        }

        patch_response = client.post("/api/patches", json=patch_payload)
        assert patch_response.status_code == 201
        patch_id = patch_response.json()["id"]

        create_session = client.post(
            "/api/sessions",
            json={
                "instruments": [
                    {"patch_id": patch_id, "midi_channel": 1},
                    {"patch_id": patch_id, "midi_channel": 2},
                ]
            },
        )
        assert create_session.status_code == 201
        session_id = create_session.json()["session_id"]

        compile_response = client.post(f"/api/sessions/{session_id}/compile")
        assert compile_response.status_code == 200
        compiled_orc = compile_response.json()["orc"]

        sfload_calls = [line for line in compiled_orc.splitlines() if f' sfload "{stored_name}"' in line]
        assert len(sfload_calls) == 1
        assert "opcode:sfload (alias)" in compiled_orc


def test_multi_instrument_compile_uses_project_engine_config(tmp_path: Path) -> None:
    from backend.app.storage.db import PatchRecord

    with _client(tmp_path) as client:
        patch_payload = {
            "name": "Control Rate Variant",
            "description": "legacy instrument timing",
            "schema_version": 1,
            "graph": {
                "nodes": [
                    {"id": "n1", "opcode": "const_a", "params": {"value": 0.05}, "position": {"x": 20, "y": 20}},
                    {"id": "n2", "opcode": "outs", "params": {}, "position": {"x": 200, "y": 20}},
                ],
                "connections": [
                    {"from_node_id": "n1", "from_port_id": "aout", "to_node_id": "n2", "to_port_id": "left"},
                    {"from_node_id": "n1", "from_port_id": "aout", "to_node_id": "n2", "to_port_id": "right"},
                ],
                "ui_layout": {},
                "engine_config": {"sr": 44100, "control_rate": 4410, "ksmps": 10, "nchnls": 2, "0dbfs": 1.0},
            },
        }

        variant_payload = {
            **patch_payload,
            "name": "Engine Variant B",
            "graph": {
                **patch_payload["graph"],
                "engine_config": {
                    "sr": 48000,
                    "control_rate": 3000,
                    "ksmps": 16,
                    "nchnls": 1,
                    "0dbfs": 0.5,
                },
            },
        }

        patch_a = client.post("/api/patches", json={**patch_payload, "name": "Engine Variant A"})
        patch_b = client.post("/api/patches", json=variant_payload)
        assert patch_a.status_code == 201
        assert patch_b.status_code == 201

        patch_a_id = patch_a.json()["id"]
        patch_b_id = patch_b.json()["id"]

        # Older library rows can still carry obsolete timing values.
        with client.app.state.container.database.session() as db:
            record = db.get(PatchRecord, patch_a_id)
            graph = json.loads(record.graph_json)
            graph["engine_config"] = {"sr": "obsolete"}
            record.graph_json = json.dumps(graph)
        restored_patch = client.get(f"/api/patches/{patch_a_id}")
        assert restored_patch.status_code == 200, restored_patch.text
        assert "engine_config" not in restored_patch.json()["graph"]

        create_session = client.post(
            "/api/sessions",
            json={
                "instruments": [
                    {"patch_id": patch_a_id, "midi_channel": 1},
                    {"patch_id": patch_b_id, "midi_channel": 2},
                ],
                "engine_config": {"sr": 32000, "control_rate": 2000},
            },
        )
        assert create_session.status_code == 201

        session_id = create_session.json()["session_id"]
        compile_response = client.post(f"/api/sessions/{session_id}/compile")
        assert compile_response.status_code == 200

        live = client.get(f"/api/sessions/{session_id}").json()["engine_config"]
        proposal = client.post("/api/performances/validate", json={"config": {
            "version": 22, "instruments": [], "engineConfig": {"sr": 32000, "control_rate": 2000}
        }})
        assert proposal.status_code == 200, proposal.text
        assert proposal.json()["engine_config"] == live
        assert live["sr"] == 32_000 and live["ksmps"] == 16
        compiled_orc = compile_response.json()["orc"]
        assert "sr = 32000" in compiled_orc
        assert "ksmps = 16" in compiled_orc
        assert "nchnls = 2" in compiled_orc
        assert "0dbfs = 1.0" in compiled_orc
        assert "instr 1" in compiled_orc
        assert "instr 2" in compiled_orc


def test_stereo_mapping_opcode_round_trip_and_compile(tmp_path: Path) -> None:
    """Editor stereo blocks persist ordinary channels, including remapped formulas."""
    payload = _audio_outlet_only_source_patch_payload(name="Stereo editor round trip")
    ports = [node["params"]["sname"] for node in payload["graph"]["nodes"] if node["opcode"] == "outleta"]
    payload["graph"]["audio_interface"] = {
        "role": "instrument",
        "guided": True,
        "groups": [{"id": "main-output", "name": "Stereo Output", "direction": "output", "layout": "stereo", "ports": ports, "purpose": "main"}],
        "mainInput": None,
        "mainOutput": "main-output",
    }
    payload["graph"]["ui_layout"] = {
        "audio_blocks": {"main-output": True},
        "input_formulas": {"out_l::asignal": {"expression": "0.5*in1", "inputs": [{"token": "in1", "from_node_id": "sig", "from_port_id": "aout"}]}},
    }
    with _client(tmp_path) as client:
        saved = client.post("/api/patches", json=payload)
        assert saved.status_code == 201, saved.text
        identity = saved.json()["id"]
        loaded = client.get(f"/api/patches/{identity}").json()
        assert loaded["graph"]["audio_interface"] == payload["graph"]["audio_interface"]
        assert loaded["graph"]["ui_layout"] == payload["graph"]["ui_layout"]
        assert all(not node["opcode"].startswith("__") for node in loaded["graph"]["nodes"])
        session = client.post("/api/sessions", json={"patch_id": identity, "midi_channel": 1})
        assert session.status_code == 201, session.text
        compiled = client.post(f"/api/sessions/{session.json()['session_id']}/compile")
        assert compiled.status_code == 200, compiled.text
        assert 'a_out_l_asignal_2 = (0.5 * a_sig_aout_1)' in compiled.json()["orc"]
        assert f'outleta "{ports[0]}", a_out_l_asignal_2' in compiled.json()["orc"]
        assert "__stereo" not in compiled.json()["orc"]

        # The editor's atomic delete payload clears both members and main references.
        payload["is_template"] = True
        payload["graph"]["nodes"] = [node for node in payload["graph"]["nodes"] if node["opcode"] != "outleta"]
        payload["graph"]["connections"] = []
        payload["graph"]["audio_interface"].update(groups=[], mainOutput=None)
        payload["graph"]["ui_layout"] = {"audio_blocks": {}}
        deleted = client.put(f"/api/patches/{identity}", json=payload)
        assert deleted.status_code == 200, deleted.text
        reloaded = client.get(f"/api/patches/{identity}").json()
        assert reloaded["graph"]["audio_interface"]["groups"] == []
        assert reloaded["graph"]["audio_interface"]["mainOutput"] is None


def test_perf_controller_opcode_metadata(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        opcode = next(item for item in client.get("/api/opcodes").json() if item["name"] == "perf_controller")
        assert opcode["inputs"] == []
        assert opcode["outputs"][0]["signal_type"] == "i"
        assert opcode["documentation_url"] == "https://csound.com/docs/manual/chnget.html"
        assert "virtual" in opcode["documentation_markdown"].lower()


@pytest.mark.parametrize("method", ["put", "patch"])
def test_continuous_controller_detection_on_save_reload_and_running_rewire(tmp_path: Path, method: str) -> None:
    from backend.tests.test_performance_controllers import controller_patch, add_init_consumer
    patch = controller_patch(always_on=True)
    with _client(tmp_path) as client:
        saved = client.post("/api/patches", json=patch.model_dump(mode="json")).json()
        identity = saved["id"]
        assert saved["performance_controllers"][0]["update_mode"] == "live"
        assert client.get(f"/api/patches/{identity}").json()["performance_controllers"] == saved["performance_controllers"]
        listed = next(item for item in client.get("/api/patches").json() if item["id"] == identity)
        assert listed["performance_controllers"] == saved["performance_controllers"]
        session = client.post("/api/sessions", json={"instruments": [
            {"id": "one", "patch_id": identity, "midi_channel": 0}]}).json()["session_id"]
        assert client.post(f"/api/sessions/{session}/start").status_code == 200
        endpoint = f"/api/sessions/{session}/instruments/one/performance-controllers"
        def update(value):
            body = {"values": {"setting": value}}
            if method == "patch":
                body["revisions"] = client.get(endpoint).json()["revisions"]
            return getattr(client, method)(endpoint, json=body)
        assert update(0.8).status_code == 200
        add_init_consumer(patch)
        patch.graph.nodes[0].params["update_mode"] = "live"  # Untrusted imported/cached classification.
        revised = client.put(f"/api/patches/{identity}", json={"graph": patch.graph.model_dump(mode="json")}).json()
        assert revised["performance_controllers"][0]["update_mode"] == "mixed"
        assert update(0.3).status_code == 409
        assert client.post(f"/api/sessions/{session}/stop").status_code == 200
        assert update(0.3).status_code == 200
        compiled = client.post(f"/api/sessions/{session}/compile").json()
        assert compiled["manifest"]["performanceControllers"]["one"]["setting"]["update_mode"] == "mixed"


@pytest.mark.parametrize("event_source", ["midiFile", "score"])
def test_performance_csd_keeps_live_compatible_continuous_controllers_at_init(tmp_path: Path, event_source: str) -> None:
    from backend.tests.test_performance_controllers import controller_patch
    payload = _performance_csd_export_payload()
    payload["eventSource"] = event_source
    definition = payload["performanceExport"]["patch_definitions"][0]
    definition.update(always_on=True, instrument_type="continuous", graph=controller_patch(always_on=True).graph.model_dump(mode="json"))
    instrument = payload["performanceExport"]["performance"]["config"]["instruments"][0]
    instrument.update(midiChannel=0, performanceControllerValues={"setting": 0.2})
    with _client(tmp_path) as client:
        response = client.post("/api/bundles/export/performance-csd", json=payload)
        assert response.status_code == 200, response.text
        with zipfile.ZipFile(BytesIO(response.content)) as archive:
            csd = archive.read(next(name for name in archive.namelist() if name.endswith(".csd"))).decode()
        assert "i_setting_iout_1 chnget" in csd
        assert "k_setting_iout_" not in csd
        assert "chnset 0.2" in csd


@pytest.mark.parametrize("event_source", ["midiFile", "score"])
def test_performance_csd_exports_respect_controller_channel_selections(tmp_path: Path, event_source: str) -> None:
    payload = _performance_csd_export_payload()
    payload["eventSource"] = event_source
    payload["performanceExport"]["performance"]["config"]["version"] = 13
    payload["midiControllers"] = [
        {"controllerNumber": 74, "value": 30, "targetChannels": [1, 16]},
        {"controllerNumber": 74, "value": 90, "targetChannels": [2, 16]},
        {"controllerNumber": 74, "value": 99, "targetChannels": [3], "enabled": False},
    ]
    automated = payload["sequencerConfig"]["controller_tracks"][0]
    automated["target_channels"] = [1, 16]
    with _client(tmp_path) as client:
        response = client.post("/api/bundles/export/performance-csd", json=payload)
        assert response.status_code == 200, response.text
        with zipfile.ZipFile(BytesIO(response.content)) as archive:
            if event_source == "midiFile":
                messages = [message for _, message in _midi_messages_with_absolute_ticks(archive.read("Offline_Export/Offline_Export.mid"))
                            if message.type == "control_change"]
                assert [(message.channel + 1, message.value) for message in messages if message.control == 74] == [
                    (1, 30), (16, 90), (2, 90)]
                assert {message.channel + 1 for message in messages if message.control == 1} == {1, 16}
            else:
                csd = archive.read("Offline_Export/Offline_Export.csd").decode()
                setters = [line.split() for line in csd.splitlines() if line.startswith("i 9000 ")]
                assert {(int(row[4]) // 128 + 1, int(row[5])) for row in setters if int(row[4]) % 128 == 74} == {
                    (1, 30), (2, 90), (16, 90)}
                assert {int(row[4]) // 128 + 1 for row in setters if int(row[4]) % 128 == 1} == {1, 16}
                for channel, value in [(1, 30), (2, 90), (16, 90)]:
                    assert f"gk_vcs_score_cc[{(channel - 1) * 128 + 74}] init {value}" in csd


@pytest.mark.parametrize("channels", [[], [0], [17], [1.5], [True], ["1"], list(range(1, 18))])
def test_csd_export_rejects_invalid_manual_controller_channels(tmp_path: Path, channels: list) -> None:
    payload = _performance_csd_export_payload()
    payload["midiControllers"] = [{"controllerNumber": 74, "value": 30, "targetChannels": channels}]
    with _client(tmp_path) as client:
        response = client.post("/api/bundles/export/performance-csd", json=payload)
        assert response.status_code == 422
        assert "targetChannels" in response.text


@pytest.mark.parametrize("archive_format", ["json", "zip"])
def test_controller_channels_survive_performance_storage_and_native_bundles(tmp_path: Path, archive_format: str) -> None:
    payload = _performance_csd_export_payload()["performanceExport"]
    config = payload["performance"]["config"]
    config["version"] = 13
    config["sequencer"] = {
        "midiControllers": [{"id": "manual", "controllerNumber": 74, "value": 30, "targetChannels": [1, 16]}],
        "controllerSequencers": [{"id": "curve", "controllerNumber": 71, "targetChannels": [2, 8]}],
    }
    with _client(tmp_path) as client:
        saved = client.post("/api/performances", json={"name": "Channels", "config": config})
        assert saved.status_code == 201
        assert client.get(f'/api/performances/{saved.json()["id"]}').json()["config"] == migrate_sequencer_timing(config)
        updated = client.put(f'/api/performances/{saved.json()["id"]}', json={"config": config})
        assert updated.status_code == 200
        exported = client.post("/api/bundles/export/performance", json=payload)
        assert exported.status_code == 200
        data = exported.content
        if archive_format == "zip":
            buffer = BytesIO()
            with zipfile.ZipFile(buffer, "w") as archive:
                archive.writestr("performance.orch.json", data)
            data = buffer.getvalue()
        imported = client.post("/api/bundles/import/expand", content=data,
            headers={"Content-Type": "application/octet-stream", "X-File-Name": f"channels.orch.{archive_format}"})
        assert imported.status_code == 200
        assert imported.json()["performance"]["config"] == migrate_sequencer_timing(migrate_arpeggiators(config))


def test_internal_master_save_restore_preview_and_repair(tmp_path: Path) -> None:
    from backend.tests.test_internal_master import legacy_patch, legacy_config
    from backend.tests.test_mixer_audio import source

    with _client(tmp_path) as client:
        saved_source = client.post('/api/patches', json=source(direct=False, always_on=False).patch.model_dump(mode='json')).json()
        old_master = client.post('/api/patches', json=legacy_patch()).json()
        config = legacy_config()
        config['instruments'][0]['patchId'] = saved_source['id']
        config['instruments'][1]['patchId'] = old_master['id']
        config['audioGraph']['routes'] = config['audioGraph']['routes'][:1]
        saved = client.post('/api/performances', json={'name': 'Migration', 'config': config})
        assert saved.status_code == 201, saved.text
        migrated = saved.json()['config']
        assert migrated['version'] == 17
        assert migrated['instruments'] == config['instruments'][:1]
        assert migrated['mixer']['strips']['$master']['gainDb'] == -1.4
        assert client.get('/api/performances/' + saved.json()['id']).json()['config'] == migrated
        state = {'version': 2, 'sequencerInstruments': config['instruments'], 'audioGraph': config['audioGraph'], 'mixer': config['mixer']}
        restored = client.put('/api/app-state', json={'state': state})
        assert restored.status_code == 200, restored.text
        assert client.get('/api/app-state').json()['state']['audioGraph']['masterId'] == '$master'
        session = {'instruments': [{'id': 'source', 'patch_id': saved_source['id'], 'midi_channel': 1}],
                   'audio_graph': migrated['audioGraph'], 'mixer': migrated['mixer']}
        count = len(client.get('/api/patches').json())
        for endpoint, body in [('/api/sessions', session), ('/api/sessions/preview', {'session': session, 'patches': [saved_source]})]:
            created = client.post(endpoint, json=body)
            assert created.status_code == 201, created.text
            compiled = client.post('/api/sessions/' + created.json()['session_id'] + '/compile')
            assert compiled.status_code == 200, compiled.text
            assert '$master' in compiled.json()['manifest']['meters']
        assert len(client.get('/api/patches').json()) == count
        config['instruments'][1]['patchId'] = 'deleted-master'
        config['mixer']['strips']['old-master']['gainDb'] = -8.7
        repaired = client.post('/api/performances/repair-master', json={'config': config})
        assert repaired.status_code == 200, repaired.text
        assert repaired.json()['mixer']['strips']['$master']['gainDb'] == -8.7
        config['audioGraph']['routes'][0]['targetPort'] = 'unknown'
        assert client.post('/api/performances/repair-master', json={'config': config}).status_code == 422


def test_legacy_master_bundle_expansion_does_not_recreate_library_patch(tmp_path: Path) -> None:
    from backend.tests.test_internal_master import legacy_patch, legacy_config

    patch = legacy_patch()
    patch['sourcePatchId'] = patch.pop('id')
    payload = {'format': 'orchestron.performance', 'version': 1, 'performance': {'name': 'Old', 'config': legacy_config()}, 'patch_definitions': [patch]}
    with _client(tmp_path) as client:
        for _ in range(2):
            response = client.post('/api/bundles/import/expand', content=json.dumps(payload), headers={'X-File-Name': 'old.orch.json'})
            assert response.status_code == 200, response.text
            converted = response.json()
            assert converted['patch_definitions'] == []
            assert converted['performance']['config']['audioGraph']['masterId'] == '$master'
            assert client.get('/api/patches').json() == []


def test_arpeggiator_v15_api_commands_validate_and_preserve_working_configuration(tmp_path):
    with _client(tmp_path) as client:
        session = _create_running_session(client)
        base = f"/api/sessions/{session}"
        config = {"arpeggiators": [{"arpeggiator_id": "arp", "input_channel": 6, "target_channel": 5,
                                   "enabled": True, "pads": [{"steps": [{"kind": "chord", "ratchets": 4}]}]}]}
        response = client.put(base + "/arpeggiators/config", json=config)
        assert response.status_code == 200
        assert response.json()[0]["state"] == "waiting_arranger"
        for command in ({"command": "launch", "pad_index": 3}, {"command": "cancel"},
                        {"command": "arrangement"}, {"command": "clear"}):
            assert client.post(base + "/arpeggiators/arp/command", json=command).status_code == 200
        assert client.post(base + "/arpeggiators/arp/command", json={"command": "launch"}).status_code == 422
        invalid = json.loads(json.dumps(config))
        invalid["arpeggiators"][0]["pads"][0]["steps"][0]["ratchets"] = 5
        assert client.put(base + "/arpeggiators/config", json=invalid).status_code == 422
        assert client.post(base + "/arpeggiators/arp/command", json={"command": "clear"}).json()[0]["enabled"]
        transport = {"tracks": [], **config, "playback_end_step": 32}
        response = client.post(base + "/sequencer/start", json={"config": transport, "arranger_active": True})
        assert response.status_code == 200
        response = client.put(base + "/sequencer/arranger", json={"active": False})
        assert response.status_code == 200
        assert response.json()["running"]  # Generic transport stays independent.


@pytest.mark.parametrize("scale_mode,degree", [("off", None), ("custom", 1)])
def test_arpeggiator_status_travels_with_audible_pcm_markers(tmp_path, scale_mode, degree):
    with _client(tmp_path) as client:
        session_id = _create_running_session(client)
        base = f"/api/sessions/{session_id}"
        response = client.put(base + "/arpeggiators/config", json={"arpeggiators": [{
            "arpeggiator_id": "arp", "input_channel": 2, "target_channel": 1,
            "enabled": True, "playback_mode": "live", "pads": [{
                "scale_mode": scale_mode, "scale_root": "C", "mode": "ionian"}]}]})
        assert response.status_code == 200
        with client.websocket_connect(f"/ws/sessions/{session_id}/browser-clock") as socket:
            socket.send_json({"type": "claim_controller", "audio_context_sample_rate": 48000,
                              "queue_low_water_frames": 1024, "queue_high_water_frames": 2048,
                              "max_blocks_per_request": 8})
            assert socket.receive_json()["type"] == "stream_config"
            socket.send_json({"type": "manual_midi", "midi": {
                "type": "note_on", "channel": 2, "note": 60, "velocity": 100}})
            socket.send_json({"type": "request_render", "block_count": 8})
            metadata = socket.receive_json()
            socket.receive_bytes()
            markers = [event for event in metadata["transport_events"] if event["kind"] == "arpeggiators"]
            assert markers
            assert any(event["payload"]["arpeggiators"][0]["active_notes"] == [60] for event in markers)
            sounding = next(event["payload"]["arpeggiators"][0] for event in markers
                            if event["payload"]["arpeggiators"][0]["active_notes"] == [60])
            assert sounding["preview_notes"] == [[60]] * 16
            assert sounding["preview_degrees"] == [[degree]] * 16
            cleared = client.post(base + "/arpeggiators/arp/command", json={"command": "clear"})
            assert cleared.status_code == 200
            assert cleared.json()[0]["preview_degrees"] == [[]] * 16
            assert all(0 <= event["target_frame_offset"] <= metadata["target_frame_count"] for event in markers)


@pytest.mark.parametrize("version", range(1, 15))
def test_arpeggiator_legacy_save_migrates_pads_without_mutating_input(tmp_path, version):
    from backend.app.services.arpeggiator_migration import migrate_arpeggiators
    old = {"version": version, "sequencer": {"arpeggiators": [{"id": "old", "name": "Old",
           "inputChannel": 6, "targetChannel": 5, "latch": True, "restartMode": "first_note",
           "pattern": "down", "octaves": 3, "rate": "1/8T", "velocityMode": "accent",
           "accentCycle": [127, 64]}], "arpeggiatorPresets": [{"id": "mine", "settings": {"rate": "1/8T"}}]}}
    migrated = migrate_arpeggiators(old)
    arp = migrated["sequencer"]["arpeggiators"][0]
    assert "pads" not in old["sequencer"]["arpeggiators"][0]
    assert (arp["playbackMode"], arp["holdMode"], arp["restartMode"]) == ("arranger", "off", "free")
    assert len(arp["pads"]) == 8
    assert arp["pads"][0]["rate"] == "1/8T"
    assert [step["velocity"] for step in arp["pads"][0]["steps"]] == [100, 50]
    assert arp["pads"][0]["fixedVelocity"] == 127
    assert len(arp["pads"][1]["steps"]) == 16
    assert migrate_arpeggiators(migrated) == migrated


@pytest.mark.parametrize("block_size", [1, 64, 511, 24000])
def test_arpeggiator_export_and_live_render_share_event_timeline(block_size):
    from backend.app.services.arpeggiator_runtime import PerformanceMidiRouter
    from backend.app.services.sequencer_runtime import SessionSequencerRuntime
    from backend.app.services.performance_export_service import _MidiCaptureService
    fixture = Path(__file__).parent / "fixtures/performances/arpeggiator_patterns.runtime.json"
    payload = _performance_csd_export_payload()
    payload["sequencerConfig"] = json.loads(fixture.read_text())
    request = PerformanceCsdExportRequest.model_validate(payload)
    exporter = PerformanceExportService(compiler_service=None, gen_asset_service=None)
    offline = exporter._capture_offline_midi_events(request=request, controller_default_channels=(5, 6))
    assert not any(event.message[0] in (0x95, 0x85) for event in offline)
    capture = _MidiCaptureService(max_events=10000)
    router = PerformanceMidiRouter(enqueue_timestamped_midi=capture.enqueue_timestamped_midi,
                                   current_engine_sample=lambda: capture.current_sample)
    runtime = SessionSequencerRuntime(session_id="live", midi_service=router, midi_input_selector="live", controller_default_channels=(5, 6),
                                     publish_event=lambda *_: None, clock_mode="render_driven")
    runtime.configure(request.sequencer_config)
    router.configure(request.sequencer_config.arpeggiators, tempo_bpm=120)
    router.set_transport(beat=0, running=True, sample=0)
    runtime.start(0)
    end = 144000
    for sample in range(0, end, block_size):
        capture.current_sample = sample
        capture.current_time_seconds = sample / 48000
        size = min(block_size, end - sample)
        runtime.advance_render_block(sample_rate=48000, ksmps=size, block_start_sample=sample)
        router.advance_render_block(block_start_sample=sample, block_end_sample=sample + size, sample_rate=48000)
        if sample < 48001 <= sample + size:
            assert router.status()[0].held_notes == [62, 65, 69]
    capture.current_sample = end
    router.shutdown()
    def notes(events):
        return sorted((round(e.time_seconds * 48000), e.message) for e in events if e.message[0] in (0x94, 0x84))
    assert notes(capture.events) == notes(offline)
    assert sum(e.message[0] == 0x94 for e in offline) == sum(e.message[0] == 0x84 for e in offline)


@pytest.mark.parametrize("event_source", ["midiFile", "score"])
def test_performance_exports_preserve_per_note_timing(tmp_path: Path, event_source: str) -> None:
    payload = _performance_csd_export_payload()
    payload["eventSource"] = event_source
    payload["performanceExport"]["performance"]["config"]["version"] = 16
    payload["sequencerConfig"]["tracks"][0]["pads"][0]["steps"] = [
        None, {"note": 60, "velocity": 100, "timing_offset_percent": -20}, None, None,
    ]
    with _client(tmp_path) as client:
        response = client.post("/api/bundles/export/performance-csd", json=payload)
        assert response.status_code == 200, response.text
        with zipfile.ZipFile(BytesIO(response.content)) as archive:
            if event_source == "midiFile":
                events = [(tick, msg.type) for tick, msg in _midi_messages_with_absolute_ticks(
                    archive.read("Offline_Export/Offline_Export.mid")) if msg.type in {"note_on", "note_off"}]
                assert events == [(96, "note_on"), (216, "note_off")]
            else:
                csd = archive.read("Offline_Export/Offline_Export.csd").decode()
                assert "i 1 0.1 0.125 60 100" in csd


@pytest.mark.parametrize("value", [-51, 51, 0.5, True, "20"])
def test_sequencer_api_rejects_invalid_timing_offsets(tmp_path: Path, value) -> None:
    with _client(tmp_path) as client:
        response = client.put("/api/sessions/unknown/sequencer/config", json={
            "tracks": [{"track_id": "lead", "pads": [{"pad_index": 0, "steps": [
                {"note": 60, "timing_offset_percent": value},
            ]}]}],
        })
        assert response.status_code == 422
        assert "timing_offset_percent" in response.text


@pytest.mark.parametrize("archive_format", ["json", "zip"])
def test_note_timing_survives_storage_and_native_bundle(tmp_path: Path, archive_format: str) -> None:
    payload = _performance_csd_export_payload()["performanceExport"]
    config = payload["performance"]["config"]
    config.update(version=16, sequencer={
        "tracks": [{"id": "lead", "pads": [{"steps": [{"note": 60, "timingOffsetPercent": -20}]}]}],
        "drummerTracks": [{"id": "drums", "pads": [{"rows": [{"rowId": "snare", "steps": [
            {"active": True, "velocity": 90, "timingOffsetPercent": 25}]}]}]}],
        "arpeggiators": [{"id": "arp", "inputChannel": 3}],
    })
    with _client(tmp_path) as client:
        saved = client.post("/api/performances", json={"name": "Timing", "config": config})
        assert saved.status_code == 201
        restored = client.get(f'/api/performances/{saved.json()["id"]}').json()["config"]
        assert restored["version"] == 17  # Arpeggiator migration must not downgrade it.
        assert restored["sequencer"]["tracks"] == config["sequencer"]["tracks"]
        response = client.post("/api/bundles/export/performance", json=payload)
        assert response.status_code == 200
        data = response.content
        if archive_format == "zip":
            buffer = BytesIO()
            with zipfile.ZipFile(buffer, "w") as archive:
                archive.writestr("timing.orch.json", data)
            data = buffer.getvalue()
        imported = client.post("/api/bundles/import/expand", content=data,
            headers={"Content-Type": "application/octet-stream", "X-File-Name": f"timing.orch.{archive_format}"})
        assert imported.status_code == 200
        actual = imported.json()["performance"]["config"]
        assert actual["version"] == 17
        assert actual["sequencer"]["drummerTracks"] == config["sequencer"]["drummerTracks"]


def test_audition_api_is_session_only_and_validates_batches_before_application(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        session_id = _create_running_session(client, patch_name="Audition API")
        prefix = f"/api/sessions/{session_id}/sequencer"
        config = {"timing": _sequencer_timing(), "playback_end_step": 128, "tracks": [
            {"track_id": "lead", "midi_channel": 1, "enabled": False, "pad_loop_enabled": True,
             "pad_loop_repeat": False, "pad_loop_sequence": [0, -4],
             "pads": [{"pad_index": 0, "length_beats": 4, "steps": [{"note": 60}]}]}]}
        assert client.put(f"{prefix}/config", json=config).status_code == 200
        for invalid in [[], [8], [-3], [0] * 257]:
            response = client.post(f"{prefix}/audition", json={"action": "start", "track_ids": ["lead"], "sequence": invalid})
            assert response.status_code == 422
        response = client.post(f"{prefix}/audition", json={"action": "start", "track_ids": ["lead", "missing"], "sequence": [0]})
        assert response.status_code == 422
        assert client.get(f"{prefix}/status").json()["auditions"] == {}
        response = client.post(f"{prefix}/audition", json={"action": "start", "track_ids": ["lead"], "sequence": [0, -2]})
        assert response.status_code == 200, response.text
        assert response.json()["auditions"]["lead"]["active"]
        assert client.post(f"{prefix}/stop").json()["auditions"] == {}
        assert client.post(f"{prefix}/start", json={"config": config, "arranger_active": True}).json()["auditions"] == {}


def test_browser_clock_audition_commands_and_audible_status(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        session_id = _create_running_session(client, patch_name="Audition browser clock")
        base = f"/api/sessions/{session_id}/sequencer"
        config = {"tracks": [{"track_id": "lead", "enabled": False,
            "pads": [{"pad_index": 0, "steps": [{"note": 60}]}]}]}
        assert client.put(base + "/config", json=config).status_code == 200
        with client.websocket_connect(f"/ws/sessions/{session_id}/browser-clock") as socket:
            socket.send_json({"type": "claim_controller", "audio_context_sample_rate": 48000,
                "queue_low_water_frames": 1024, "queue_high_water_frames": 2048, "max_blocks_per_request": 8})
            assert socket.receive_json()["type"] == "stream_config"
            socket.send_json({"type": "audition", "request_id": "first", "action": "start",
                "track_ids": ["lead"], "sequence": [0, -2]})
            response = socket.receive_json()
            assert response["request_id"] == "first"
            assert response["sequencer_status"]["auditions"]["lead"]["active"]
            socket.send_json({"type": "request_render", "block_count": 8})
            metadata = socket.receive_json()
            socket.receive_bytes()
            assert any(event["payload"].get("auditions", {}).get("lead", {}).get("active")
                for event in metadata["transport_events"])
            for action, expected in [("start", "start"), ("cancel", None), ("return", "return"), ("cancel", None)]:
                socket.send_json({"type": "audition", "request_id": action, "action": action,
                    "track_ids": ["lead"], "sequence": [0] if action == "start" else []})
                status = socket.receive_json()["sequencer_status"]
                assert status["auditions"]["lead"] == {"active": True, "queued": expected}
            socket.send_json({"type": "audition", "request_id": "stop", "action": "stop", "track_ids": ["lead"]})
            status = socket.receive_json()["sequencer_status"]
            assert status["auditions"] == {} and not status["running"]


@pytest.mark.parametrize("archive_format", ["json", "zip"])
def test_definition_colours_survive_native_bundles_and_performance_storage(tmp_path: Path, archive_format: str) -> None:
    payload = _performance_csd_export_payload()["performanceExport"]
    config = payload["performance"]["config"]
    config["version"] = 16
    fixture = json.loads((Path(__file__).parent / "fixtures/performances/device_names.json").read_text())
    config["sequencer"] = fixture["config"]["sequencer"]
    pattern = {"rootSequence": [{"type": "pad", "padIndex": 0}],
        "groups": [{"id": "A", "sequence": []}], "superGroups": [],
        "definitionColors": {"pad:0": "#123456", "group:A": "#abcdef"}}
    config["sequencer"]["tracks"][0]["padLoopPattern"] = pattern
    with _client(tmp_path) as client:
        saved = client.post("/api/performances", json={"name": "Colours", "config": config})
        assert saved.status_code == 201
        assert saved.json()["config"]["sequencer"]["tracks"][0]["padLoopPattern"] == pattern
        exported = client.post("/api/bundles/export/performance", json=payload)
        assert exported.status_code == 200
        data = exported.content
        if archive_format == "zip":
            buffer = BytesIO()
            with zipfile.ZipFile(buffer, "w") as archive:
                archive.writestr("performance.orch.json", data)
            data = buffer.getvalue()
        imported = client.post("/api/bundles/import/expand", content=data,
            headers={"Content-Type": "application/octet-stream", "X-File-Name": f"colours.orch.{archive_format}"})
        assert imported.status_code == 200
        assert imported.json()["performance"]["config"]["sequencer"]["tracks"][0]["padLoopPattern"] == pattern


@pytest.mark.parametrize("archive_format", ["json", "zip"])
def test_routing_layout_survives_storage_app_state_and_native_bundles(tmp_path: Path, archive_format: str) -> None:
    payload = _performance_csd_export_payload()["performanceExport"]
    config = payload["performance"]["config"]
    layout = {"$master": {"x": -120.5, "y": 82}, "$output": {"x": 900, "y": 40}}
    config["routingLayout"] = layout
    with _client(tmp_path) as client:
        saved = client.post("/api/performances", json={"name": "Routing layout", "config": config})
        assert saved.status_code == 201, saved.text
        assert client.get(f'/api/performances/{saved.json()["id"]}').json()["config"]["routingLayout"] == layout
        state = {"version": 4, "routingLayout": layout}
        assert client.put("/api/app-state", json={"state": state}).status_code == 200
        assert client.get("/api/app-state").json()["state"]["routingLayout"] == layout
        exported = client.post("/api/bundles/export/performance", json=payload)
        assert exported.status_code == 200
        data = exported.content
        if archive_format == "zip":
            buffer = BytesIO()
            with zipfile.ZipFile(buffer, "w") as archive:
                archive.writestr("performance.orch.json", data)
            data = buffer.getvalue()
        expanded = client.post("/api/bundles/import/expand", content=data,
            headers={"Content-Type": "application/octet-stream", "X-File-Name": f"routing.orch.{archive_format}"})
        assert expanded.status_code == 200, expanded.text
        assert expanded.json()["performance"]["config"]["routingLayout"] == layout


@pytest.mark.parametrize("archive_format", ["json", "zip"])
def test_arranger_history_survives_storage_app_state_and_native_bundles(tmp_path: Path, archive_format: str) -> None:
    payload = _performance_csd_export_payload()["performanceExport"]
    config = payload["performance"]["config"]
    fixture = json.loads((Path(__file__).parent / "fixtures/performances/arranger_seek.json").read_text())
    config["version"] = 16
    config["sequencer"] = fixture["config"]["sequencer"]
    track = config["sequencer"]["tracks"][0]
    history = {
        "version": 1,
        "cursor": 1,
        "entries": [
            {"action": "source", "labels": [track["name"]], "changes": [
                {"id": track["id"], "kind": "sequencer", "before": {"source": False}, "after": {"source": True}},
            ]},
            {"action": "repeat", "labels": [track["name"]], "changes": [
                {"id": track["id"], "kind": "sequencer", "before": {"repeat": track["padLoopRepeat"]}, "after": {"repeat": not track["padLoopRepeat"]}},
            ]},
        ],
        "basis": [{"id": track["id"], "kind": "sequencer", "pattern": track["padLoopPattern"],
            "source": True, "repeat": track["padLoopRepeat"], "lengths": [pad["lengthBeats"] for pad in track["pads"]], "ratio": [1, 1], "pads": {}}],
    }
    config["arrangerHistory"] = history
    with _client(tmp_path) as client:
        saved = client.post("/api/performances", json={"name": "History", "config": config})
        assert saved.status_code == 201, saved.text
        path = f'/api/performances/{saved.json()["id"]}'
        assert client.get(path).json()["config"]["arrangerHistory"] == history
        assert client.put(path, json={"config": config}).json()["config"]["arrangerHistory"] == history
        state = {"version": 2, "sequencer": config["sequencer"], "arrangerHistory": history}
        assert client.put("/api/app-state", json={"state": state}).status_code == 200
        assert client.get("/api/app-state").json()["state"]["arrangerHistory"] == history
        exported = client.post("/api/bundles/export/performance", json=payload)
        assert exported.status_code == 200
        data = exported.content
        if archive_format == "zip":
            buffer = BytesIO()
            with zipfile.ZipFile(buffer, "w") as archive:
                archive.writestr("performance.orch.json", data)
            data = buffer.getvalue()
        imported = client.post("/api/bundles/import/expand", content=data,
            headers={"Content-Type": "application/octet-stream", "X-File-Name": f"history.orch.{archive_format}"})
        assert imported.status_code == 200, imported.text
        assert imported.json()["performance"]["config"]["arrangerHistory"] == history


def test_momentary_preview_http_websocket_ordering_and_persistence(tmp_path: Path) -> None:
    config = json.loads((Path(__file__).parent / "fixtures/sequencers/momentary_preview.json").read_text())
    with _client(tmp_path) as client:
        session_id = _create_running_session(client, patch_name="Momentary preview")
        base = f"/api/sessions/{session_id}/sequencer"
        assert client.put(base + "/config", json=config).status_code == 200
        start = {"action": "preview_start", "gesture_id": "hold", "revision": 1, "track_ids": ["lead"], "sequence": [1]}
        assert client.post(base + "/audition", json={**start, "gesture_id": None}).status_code == 422
        assert client.post(base + "/audition", json={**start, "track_ids": ["lead", "missing"]}).status_code == 422
        result = client.post(base + "/audition", json=start)
        assert result.status_code == 200, result.text
        assert result.json()["auditions"]["lead"]["preview_gesture"] == "hold"
        assert result.json()["running"] and not result.json()["arranger_active"]
        assert result.json()["auditions"]["lead"]["preview_active"]
        assert not next(t for t in result.json()["tracks"] if t["track_id"] == "other")["enabled"]
        with client.websocket_connect(f"/ws/sessions/{session_id}/browser-clock") as socket:
            socket.send_json({"type": "claim_controller", "audio_context_sample_rate": 48000,
                "queue_low_water_frames": 1024, "queue_high_water_frames": 2048, "max_blocks_per_request": 8})
            assert socket.receive_json()["type"] == "stream_config"
            end = {"action": "preview_end", "gesture_id": "hold", "revision": 2, "track_ids": ["lead"]}
            socket.send_json({**end, "type": "audition", "request_id": "release"})
            status = socket.receive_json()["sequencer_status"]
            assert not status["auditions"] and not status["running"]
            assert client.post(base + "/audition", json=start).status_code == 409
            socket.send_json({**start, "type": "audition", "request_id": "stale"})
            error = socket.receive_json()
            assert error["type"] == "sequencer_error" and error["request_id"] == "stale"
            socket.send_json({**start, "revision": 3, "type": "audition", "request_id": "again"})
            status = socket.receive_json()["sequencer_status"]
            assert status["auditions"]["lead"]["active"]
            assert status["running"] and not status["arranger_active"]
            assert client.post(base + "/audition", json={**end, "revision": 4}).json()["auditions"] == {}
            assert client.post(base + "/start", json={"config": config, "arranger_active": True}).json()["arranger_active"]
            socket.send_json({**start, "revision": 5, "type": "audition", "request_id": "queued"})
            status = socket.receive_json()["sequencer_status"]
            assert status["arranger_active"]
            assert status["auditions"]["lead"]["queued"] == "start"
            assert not status["auditions"]["lead"]["preview_active"]
            assert client.post(base + "/audition", json={**end, "revision": 6}).json()["auditions"] == {}
            status = client.post(base + "/audition", json={**start, "revision": 7}).json()
            assert status["auditions"]["lead"]["queued"] == "start"
            socket.send_json({**end, "revision": 8, "type": "audition", "request_id": "cancel-queued"})
            assert socket.receive_json()["sequencer_status"]["auditions"] == {}


def test_lane_output_api_is_temporary_atomic_and_revisioned(tmp_path: Path) -> None:
    config = json.loads((Path(__file__).parent / "fixtures/sequencers/arranger_seek.json").read_text())
    config["tracks"].append({**config["tracks"][0], "track_id": "other"})
    with _client(tmp_path) as client:
        session_id = _create_running_session(client, patch_name="Lane controls")
        base = f"/api/sessions/{session_id}/sequencer"
        assert client.put(base + "/config", json=config).status_code == 200
        request = {"revision": 1, "lanes": {"lead": {"solo": True}}}
        response = client.put(base + "/lane-output", json=request)
        assert response.status_code == 200, response.text
        assert response.json()["lane_output"]["lanes"]["other"]["suppressed"]
        before = client.get(base + "/status").json()
        assert client.put(base + "/lane-output", json={"revision": 0, "lanes": {}}).status_code == 409
        assert client.put(base + "/lane-output", json={"revision": 2, "lanes": {"lead": {"mute": True}, "missing": {}}}).status_code == 422
        assert client.get(base + "/status").json() == before
        # A configuration captured before the latest command cannot restore old controls.
        config["lane_output"] = {"revision": 0, "lanes": {}}
        # Regular configuration/stop/start retain controls without changing authored enablement.
        assert client.put(base + "/config", json=config).json()["lane_output"] == before["lane_output"]
        assert client.post(base + "/stop").json()["lane_output"] == before["lane_output"]
        status = client.post(base + "/start", json={"config": config, "arranger_active": True}).json()
        assert status["lane_output"] == before["lane_output"]
        assert all(track["enabled"] for track in status["tracks"])
        assert client.post(base + "/audition", json={"action": "start", "track_ids": ["lead"], "sequence": [1]}).json()["lane_output"] == before["lane_output"]
        config["lane_output"] = {"revision": 2, "lanes": {}}
        assert not client.post(base + "/seek", json={"config": config, "position_step": 9}).json()["lane_output"]["lanes"]["other"]["suppressed"]


def test_browser_clock_lane_output_errors_preserve_connection_and_audible_status(tmp_path: Path) -> None:
    config = json.loads((Path(__file__).parent / "fixtures/sequencers/arranger_seek.json").read_text())
    with _client(tmp_path) as client:
        session_id = _create_running_session(client, patch_name="Lane controls WebSocket")
        base = f"/api/sessions/{session_id}/sequencer"
        assert client.put(base + "/config", json=config).status_code == 200
        with client.websocket_connect(f"/ws/sessions/{session_id}/browser-clock") as socket:
            socket.send_json({"type": "claim_controller", "audio_context_sample_rate": 48000,
                "queue_low_water_frames": 1024, "queue_high_water_frames": 2048, "max_blocks_per_request": 8})
            assert socket.receive_json()["type"] == "stream_config"
            socket.send_json({"type": "lane_output", "request_id": "mute", "revision": 3, "lanes": {"lead": {"mute": True}}})
            response = socket.receive_json()
            assert response["request_id"] == "mute"
            assert response["sequencer_status"]["lane_output"]["lanes"]["lead"]["mute"]
            socket.send_json({"type": "lane_output", "request_id": "old", "revision": 2, "lanes": {}})
            error = socket.receive_json()
            assert error["type"] == "sequencer_error" and error["request_id"] == "old"
            socket.send_json({"type": "request_render", "block_count": 8})
            metadata = socket.receive_json()
            socket.receive_bytes()
            assert any(event["payload"].get("lane_output", {}).get("revision") == 3 for event in metadata["transport_events"])
            assert client.get(base + "/status").json()["lane_output"]["lanes"]["lead"]["mute"]


@pytest.mark.parametrize("event_source", ["midiFile", "score"])
def test_lane_output_has_no_effect_on_offline_exports(tmp_path: Path, event_source: str) -> None:
    payload = _performance_csd_export_payload()
    payload["eventSource"] = event_source
    payload["performanceExport"]["performance"]["config"]["version"] = 16
    with _client(tmp_path) as client:
        baseline = client.post("/api/bundles/export/performance-csd", json=payload)
        assert baseline.status_code == 200, baseline.text
        # Even an explicit runtime snapshot must never mute an offline export.
        payload["sequencerConfig"]["lane_output"] = {"revision": 10, "lanes": {
            "voice-1": {"mute": True}, "cc-1": {"solo": True}}}
        muted = client.post("/api/bundles/export/performance-csd", json=payload)
        assert muted.status_code == 200, muted.text
        with zipfile.ZipFile(BytesIO(baseline.content)) as expected, zipfile.ZipFile(BytesIO(muted.content)) as actual:
            assert actual.namelist() == expected.namelist()
            for name in expected.namelist():
                assert actual.read(name) == expected.read(name)


def test_workspace_audition_http_websocket_layers_and_validation(tmp_path: Path) -> None:
    config = json.loads((Path(__file__).parent / "fixtures/sequencers/momentary_preview.json").read_text())
    with _client(tmp_path) as client:
        session_id = _create_running_session(client, patch_name="Workspace audition")
        base = f"/api/sessions/{session_id}/sequencer"
        assert client.put(base + "/config", json=config).status_code == 200
        start = {"action": "workspace_start", "gesture_id": "workspace", "revision": 1, "track_ids": ["lead"], "sequence": [0, -2, 1]}
        for invalid in [{"gesture_id": None}, {"sequence": []}, {"sequence": [0] * 257}, {"track_ids": ["lead", "missing"]}, {"track_ids": [], "arpeggiator_id": "arp"}]:
            assert client.post(base + "/audition", json={**start, **invalid}).status_code == 422
        result = client.post(base + "/audition", json=start)
        assert result.status_code == 200, result.text
        assert result.json()["auditions"]["lead"]["workspace_active"]
        assert result.json()["auditions"]["lead"]["workspace_sequence"] == start["sequence"]
        assert result.json()["auditions"]["lead"]["workspace_position"] == 0
        assert not result.json()["arranger_active"]
        preview = {"action": "preview_start", "gesture_id": "speaker", "revision": 1, "track_ids": ["lead"], "sequence": [1]}
        preview_status = client.post(base + "/audition", json=preview).json()["auditions"]["lead"]
        assert preview_status["preview_active"]
        assert preview_status["workspace_position"] is None
        with client.websocket_connect(f"/ws/sessions/{session_id}/browser-clock") as socket:
            socket.send_json({"type": "claim_controller", "audio_context_sample_rate": 48000,
                "queue_low_water_frames": 1024, "queue_high_water_frames": 2048, "max_blocks_per_request": 8})
            assert socket.receive_json()["type"] == "stream_config"
            socket.send_json({"type": "audition", "request_id": "release-speaker", "action": "preview_end", "gesture_id": "speaker", "revision": 2, "track_ids": ["lead"]})
            status = socket.receive_json()["sequencer_status"]
            assert status["auditions"]["lead"]["workspace_active"]
            assert status["auditions"]["lead"]["workspace_sequence"] == start["sequence"]
            assert status["auditions"]["lead"]["workspace_position"] == 0
            assert "preview_gesture" not in status["auditions"]["lead"]
            end = {"type": "audition", "request_id": "stop-workspace", "action": "workspace_end", "gesture_id": "workspace", "revision": 2, "track_ids": ["lead"]}
            socket.send_json(end)
            status = socket.receive_json()["sequencer_status"]
            assert not status["auditions"] and not status["running"]
            assert client.post(base + "/audition", json=start).status_code == 409


def test_clip_audition_render_markers_stay_bounded_beyond_finite_song_end(tmp_path: Path) -> None:
    # A short silent peer used to schedule a new event every musical tick after
    # its end, flooding browser-clock JSON while the audition kept playing.
    config = {"playback_end_step": 1, "tracks": [{"track_id": name,
        "length_beats": 1, "enabled": False, "pad_loop_enabled": True,
        "pads": [{"pad_index": 0, "length_beats": 1, "steps": [60, None, 62, None]}],
        "clip_schedule": {"end": 1260, "clips": [{"id": "short", "start": 0,
            "length": 1260, "content": [{"pad": 0, "length": 20160}]}]}}
        for name in ["edit", "inactive"]]}
    with _client(tmp_path) as client:
        session_id = _create_running_session(client, patch_name="Clip audition markers")
        base = f"/api/sessions/{session_id}/sequencer"
        response = client.put(base + "/config", json=config)
        assert response.status_code == 200, response.text
        response = client.post(base + "/audition", json={"action": "workspace_start",
            "gesture_id": "draft", "revision": 1, "track_ids": ["edit"], "sequence": [0]})
        assert response.status_code == 200, response.text
        with client.websocket_connect(f"/ws/sessions/{session_id}/browser-clock") as socket:
            socket.send_json({"type": "claim_controller", "audio_context_sample_rate": 48000,
                "queue_low_water_frames": 1024, "queue_high_water_frames": 2048, "max_blocks_per_request": 32})
            assert socket.receive_json()["type"] == "stream_config"
            rendered = 0
            while rendered < 48000:
                socket.send_json({"type": "request_render", "block_count": 32})
                metadata = socket.receive_json()
                assert metadata["type"] == "render_chunk"
                socket.receive_bytes()
                rendered += metadata["target_frame_count"]
                assert len(metadata["transport_events"]) < 64
            status = client.get(base + "/status").json()
            assert status["running"] and status["auditions"]["edit"]["workspace_active"]


@pytest.mark.parametrize("preview", [False, True])
def test_device_play_after_arranger_stop_renders_real_csound_audio(tmp_path, monkeypatch, preview):
    import numpy as np
    from backend.tests.csound_test_support import load_patch_fixture
    from backend.tests.test_sequencer_source_transport import runtime as source_fixture

    with _client(tmp_path) as client:
        monkeypatch.setenv("VISUALCSOUND_FORCE_MOCK_ENGINE", "false")
        patch = client.post("/api/patches", json=load_patch_fixture("velocity_if").model_dump(mode="json"))
        assert patch.status_code == 201, patch.text
        created = client.post("/api/sessions", json={"patch_id": patch.json()["id"]})
        assert created.status_code == 201, created.text
        session = created.json()["session_id"]
        assert client.post(f"/api/sessions/{session}/compile").status_code == 200
        base = f"/api/sessions/{session}/sequencer"
        config = source_fixture()[1].model_dump(mode="json")
        response = client.post(base + "/device-transport", json={"action": "play", "arranger": True, "config": config})
        assert response.status_code == 200, response.text
        runtime = client.app.state.container.session_service._sessions[session]
        assert runtime.worker.backend == "ctcsound", "This regression must use actual synthesis."
        with client.websocket_connect(f"/ws/sessions/{session}/browser-clock") as socket:
            socket.send_json({"type": "claim_controller", "audio_context_sample_rate": 48000,
                "queue_low_water_frames": 1024, "queue_high_water_frames": 2048, "max_blocks_per_request": 512})
            assert socket.receive_json()["type"] == "stream_config"

            def render():
                socket.send_json({"type": "request_render", "block_count": 512})
                metadata = socket.receive_json()
                assert metadata["type"] == "render_chunk", metadata
                return np.frombuffer(socket.receive_bytes(), dtype="<f4")

            def transport(**request):
                socket.send_json({"type": "device_transport", "request_id": "control", **request})
                response = socket.receive_json()
                assert response["type"] == "sequencer_status", response
                return response["sequencer_status"]

            assert np.max(np.abs(render())) > .001
            transport(action="stop", arranger=True)
            render()  # Allow release tails to decay.
            assert np.max(np.abs(render())) < .00001
            if preview:
                for action, revision in [("preview_start", 1), ("preview_end", 2)]:
                    socket.send_json({"type": "audition", "request_id": action, "action": action,
                        "track_ids": ["lead"], "sequence": [1], "gesture_id": "speaker", "revision": revision})
                    assert socket.receive_json()["type"] == "sequencer_status"
                    render()
            status = transport(action="play", track_ids=["lead"], position_step=0)
            assert status["running"] and not status["arranger_active"]
            assert np.max(np.abs(render())) > .001
            transport(action="stop", track_ids=["lead"])
            render()
            assert np.max(np.abs(render())) < .00001


def test_new_score_clip_plays_saved_pattern_after_editor_audition(tmp_path, monkeypatch):
    import numpy as np
    from backend.tests.csound_test_support import load_patch_fixture
    from backend.tests.test_sequencer_source_transport import new_score_clip

    with _client(tmp_path) as client:
        monkeypatch.setenv("VISUALCSOUND_FORCE_MOCK_ENGINE", "false")
        patch = client.post("/api/patches", json=load_patch_fixture("velocity_if").model_dump(mode="json")).json()
        session = client.post("/api/sessions", json={"patch_id": patch["id"]}).json()["session_id"]
        assert client.post(f"/api/sessions/{session}/compile").status_code == 200
        base = f"/api/sessions/{session}/sequencer"
        score = {**new_score_clip(), "midi_channel": 1}
        config = {"playback_loop": True, "playback_end_step": 64, "tracks": [
            {"track_id": "backing", "pad_loop_enabled": True, "pads": [{"pad_index": 0, "length_beats": 1}],
             "clip_schedule": score["clip_schedule"]}]}
        response = client.post(base + "/device-transport", json={"action": "play", "arranger": True, "config": config})
        assert response.status_code == 200, response.text
        config["score_tracks"] = [score]
        response = client.put(base + "/config", json=config)
        assert response.status_code == 200, response.text
        with client.websocket_connect(f"/ws/sessions/{session}/browser-clock") as socket:
            socket.send_json({"type": "claim_controller", "audio_context_sample_rate": 48000,
                "queue_low_water_frames": 1024, "queue_high_water_frames": 2048, "max_blocks_per_request": 512})
            assert socket.receive_json()["type"] == "stream_config"

            def render_second():
                peak, frames = 0.0, 0
                while frames < 48000:
                    socket.send_json({"type": "request_render", "block_count": 512})
                    metadata = socket.receive_json()
                    assert metadata["type"] == "render_chunk", metadata
                    peak = max(peak, float(np.abs(np.frombuffer(socket.receive_bytes(), dtype="<f4")).max()))
                    frames += metadata["target_frame_count"]
                return peak

            assert render_second() < .00001
            edit = {"type": "audition", "track_ids": ["score"], "gesture_id": "edit", "request_id": "edit"}
            socket.send_json({**edit, "action": "workspace_start", "revision": 1, "sequence": [1], "clip_context": True})
            assert socket.receive_json()["type"] == "sequencer_status"
            assert render_second() > .001
            score["pads"][0]["notes"] = [{**score["pads"][1]["notes"][0], "pitch": 67}]
            response = client.put(base + "/config", json=config)
            assert response.status_code == 200, response.text
            socket.send_json({**edit, "action": "workspace_end", "revision": 2})
            status = socket.receive_json()["sequencer_status"]
            assert status["arranger_active"] and not status["auditions"]
            render_second()  # Let the audition's release tail finish.
            assert render_second() > .001


def test_device_transport_starts_and_stops_all_drummer_rows_atomically(tmp_path):
    from backend.tests.test_sequencer_source_transport import runtime as source_fixture
    config = source_fixture()[1].model_dump(mode="json")
    rows = ["drumrow:kit:kick", "drumrow:kit:snare"]
    for track, identity in zip(config["tracks"], rows):
        track["track_id"] = identity
    with _client(tmp_path) as client:
        session = _create_running_session(client)
        base = f"/api/sessions/{session}/sequencer"
        assert client.post(base + "/device-transport", json={"action": "play", "track_ids": rows[:1], "config": config}).status_code == 422
        response = client.post(base + "/device-transport", json={"action": "play", "track_ids": rows, "config": config})
        assert response.status_code == 200, response.text
        status = response.json()
        assert [t["enabled"] for t in status["tracks"]] == [True, True, False]
        assert status["tracks"][0]["runtime_pad_start_subunit"] == status["tracks"][1]["runtime_pad_start_subunit"]
        response = client.post(base + "/device-transport", json={"action": "stop", "track_ids": rows})
        assert response.status_code == 200 and not response.json()["running"]
        assert not any(t["enabled"] for t in response.json()["tracks"])


def test_stale_runtime_device_commands_leave_the_prepared_music_alone(tmp_path):
    from backend.tests.test_sequencer_source_transport import runtime as source_fixture
    config = source_fixture(loop=True)[1].model_dump(mode="json")
    with _client(tmp_path) as client:
        session = _create_running_session(client)
        base = f"/api/sessions/{session}/sequencer"
        prepared = client.put(base + "/config", json=config)
        prepared.raise_for_status()
        generation = prepared.json()["configuration_generation"]
        before = client.get(base + "/status").json()
        for method, endpoint, data in [
            (client.post, "/device-transport", {"action": "play", "track_ids": ["manual"]}),
            (client.post, "/device-transport", {"action": "play", "arranger": True, "config": config}),
            (client.post, "/audition", {"action": "workspace_start", "gesture_id": "live-launcher",
                                         "revision": 1, "sequence": [1], "track_ids": ["manual"]}),
            (client.put, "/lane-output", {"revision": 1, "lanes": {"manual": {"mute": True}}}),
        ]:
            response = method(base + endpoint, json={**data, "expected_generation": generation - 1})
            assert response.status_code == 409, response.text
        after = client.get(base + "/status").json()
        for key in ("configuration_generation", "lane_output", "auditions", "running", "arranger_active"):
            assert after[key] == before[key]


def test_device_transport_http_and_browser_clock_preserve_manual_lane(tmp_path):
    from backend.tests.test_sequencer_source_transport import runtime as source_fixture
    config = source_fixture(loop=True)[1].model_dump(mode="json")
    with _client(tmp_path) as client:
        session = _create_running_session(client)
        base = f"/api/sessions/{session}/sequencer"
        assert client.post(base + "/device-transport", json={
            "action": "play", "arranger": True, "live_launch": True, "config": config,
        }).status_code == 422
        response = client.post(base + "/device-transport", json={"action": "play", "track_ids": ["manual"], "live_launch": True, "pad_index": 1, "config": config})
        assert response.status_code == 200, response.text
        assert response.json()["independent_sources"] and not response.json()["arranger_active"]
        assert next(t for t in response.json()["tracks"] if t["track_id"] == "manual")["active_pad"] == 1
        assert not next(t for t in response.json()["tracks"] if t["track_id"] == "lead")["enabled"]
        response = client.post(base + "/device-transport", json={"action": "play", "arranger": True, "config": config})
        assert response.status_code == 200, response.text
        assert response.json()["arranger_active"]
        reset = 8 * TRANSPORT_SUBUNITS_PER_STEP + 1
        response = client.post(base + "/device-transport", json={"action": "stop", "arranger": True, "reset_position_subunit": reset})
        assert response.status_code == 200, response.text
        assert response.json()["arrangement_transport_subunit"] == reset
        assert client.post(base + "/device-transport", json={"action": "stop", "track_ids": ["manual"], "reset_position_subunit": 0}).status_code == 422
        assert response.json()["running"] and not response.json()["arranger_active"]
        assert next(t for t in response.json()["tracks"] if t["track_id"] == "manual")["enabled"]
        with client.websocket_connect(f"/ws/sessions/{session}/browser-clock") as socket:
            socket.send_json({"type": "claim_controller", "audio_context_sample_rate": 48000,
                "queue_low_water_frames": 1024, "queue_high_water_frames": 2048, "max_blocks_per_request": 8})
            assert socket.receive_json()["type"] == "stream_config"
            socket.send_json({"type": "device_transport", "request_id": "lead-play", "action": "play", "track_ids": ["lead"]})
            response = socket.receive_json()
            assert response["type"] == "sequencer_status", response
            assert response["request_id"] == "lead-play"
            status = response["sequencer_status"]
            assert status["arrangement_running"] and not status["arranger_active"]
            assert status["arrangement_transport_subunit"] == 8 * TRANSPORT_SUBUNITS_PER_STEP
            assert next(t for t in status["tracks"] if t["track_id"] == "lead")["enabled"]
            socket.send_json({"type": "request_render", "block_count": 8})
            metadata = socket.receive_json()
            socket.receive_bytes()
            source_events = [event["payload"] for event in metadata["transport_events"] if event["payload"].get("independent_sources")]
            assert source_events and status["source_transport_revision"] > 0
            assert all(event["source_transport_revision"] == status["source_transport_revision"] for event in source_events)
        before = client.get(base + "/status").json()
        invalid = client.post(base + "/device-transport", json={"action": "play", "track_ids": ["lead", "manual"], "config": config})
        assert invalid.status_code == 422
        assert client.get(base + "/status").json()["tracks"] == before["tracks"]


@pytest.mark.parametrize("kind", ["controller", "arranger", "live"])
def test_controller_and_arpeggiator_workspace_api_and_audible_status(tmp_path: Path, kind: str) -> None:
    config = json.loads((Path(__file__).parent / "fixtures/sequencers/momentary_preview.json").read_text())
    identity = "filter" if kind == "controller" else "arp"
    target = {"track_ids": [identity]} if kind == "controller" else {"arpeggiator_id": identity}
    config["controller_tracks"] = [{"track_id": "filter", "controller_number": 74, "target_channels": [1],
        "pads": [{"pad_index": i, "length_beats": 1, "keypoints": [{"position": 0, "value": 30 + i}]} for i in (0, 1)]}]
    config["arpeggiators"] = [{"arpeggiator_id": "arp", "input_channel": 2, "target_channel": 1,
                              "playback_mode": "live" if kind == "live" else "arranger", "enabled": False}]
    with _client(tmp_path) as client:
        session = _create_running_session(client, patch_name="Controller/arp workspace")
        base = f"/api/sessions/{session}/sequencer"
        assert client.put(base + "/config", json=config).status_code == 200
        start = {**target, "action": "workspace_start", "gesture_id": "workspace", "revision": 1, "sequence": [0, -1, 1]}
        for invalid in ({"sequence": []}, {"sequence": [8]}, {"sequence": [0] * 257}, {"revision": None}):
            assert client.post(base + "/audition", json={**start, **invalid}).status_code == 422
        response = client.post(base + "/audition", json=start)
        assert response.status_code == 200, response.text
        state = response.json()["auditions"][identity]
        assert state["workspace_active"] and state["workspace_position"] == 0
        assert not response.json()["arranger_active"]
        # Another workspace must not be lost when router-only audible markers arrive.
        other = client.post(base + "/audition", json={"action": "workspace_start", "gesture_id": "other", "revision": 1, "track_ids": ["lead"], "sequence": [1]})
        assert identity in other.json()["auditions"] and "lead" in other.json()["auditions"]
        with client.websocket_connect(f"/ws/sessions/{session}/browser-clock") as socket:
            socket.send_json({"type": "claim_controller", "audio_context_sample_rate": 48000,
                "queue_low_water_frames": 1024, "queue_high_water_frames": 2048, "max_blocks_per_request": 8})
            assert socket.receive_json()["type"] == "stream_config"
            socket.send_json({"type": "request_render", "block_count": 8})
            metadata = socket.receive_json()
            socket.receive_bytes()
            assert any(event["payload"].get("auditions", {}).get(identity, {}).get("workspace_sequence") == [0, -1, 1]
                       for event in metadata["transport_events"])
            socket.send_json({"type": "audition", "request_id": "end", **target, "action": "workspace_end", "gesture_id": "workspace", "revision": 2})
            status = socket.receive_json()["sequencer_status"]
            assert identity not in status["auditions"] and "lead" in status["auditions"]
        assert client.post(base + "/audition", json=start).status_code == 409
        assert client.post(base + "/stop").json()["auditions"] == {}


@pytest.mark.parametrize("enabled", [False, True])
@pytest.mark.parametrize("archive_format", ["json", "zip"])
def test_arranger_song_loop_survives_storage_app_state_and_native_bundles(tmp_path: Path, enabled: bool, archive_format: str) -> None:
    payload = _performance_csd_export_payload()["performanceExport"]
    config = payload["performance"]["config"]
    config["version"] = 16
    config["sequencer"] = json.loads((Path(__file__).parent / "fixtures/performances/arranger_seek.json").read_text())["config"]["sequencer"]
    config["sequencer"]["arrangerSongLoopEnabled"] = enabled
    with _client(tmp_path) as client:
        saved = client.post("/api/performances", json={"name": "Song loop", "config": config})
        assert saved.status_code == 201, saved.text
        path = f'/api/performances/{saved.json()["id"]}'
        assert client.get(path).json()["config"]["sequencer"]["arrangerSongLoopEnabled"] is enabled
        assert client.put(path, json={"config": config}).json()["config"]["sequencer"]["arrangerSongLoopEnabled"] is enabled
        state = {"version": 2, "sequencer": config["sequencer"]}
        assert client.put("/api/app-state", json={"state": state}).status_code == 200
        assert client.get("/api/app-state").json()["state"]["sequencer"]["arrangerSongLoopEnabled"] is enabled
        exported = client.post("/api/bundles/export/performance", json=payload)
        assert exported.status_code == 200, exported.text
        data = exported.content
        if archive_format == "zip":
            buffer = BytesIO()
            with zipfile.ZipFile(buffer, "w") as archive:
                archive.writestr("performance.orch.json", data)
            data = buffer.getvalue()
        imported = client.post("/api/bundles/import/expand", content=data,
            headers={"Content-Type": "application/octet-stream", "X-File-Name": f"loop.orch.{archive_format}"})
        assert imported.status_code == 200, imported.text
        assert imported.json()["performance"]["config"]["sequencer"]["arrangerSongLoopEnabled"] is enabled


@pytest.mark.parametrize("path", ["/client", "/client/", "/client/index.html"])
def test_frontend_entry_revalidates_after_rebuild(tmp_path: Path, path: str) -> None:
    with _client(tmp_path) as client:
        response = client.get(path)
        assert response.status_code == 200
        assert response.headers["cache-control"] == "no-cache"
        assert response.headers["cross-origin-opener-policy"] == "same-origin"
        assert response.headers["cross-origin-embedder-policy"] == "require-corp"
        etag = response.headers["etag"]
        unchanged = client.get(path, headers={"If-None-Match": etag})
        assert unchanged.status_code == 304
        assert unchanged.headers["cache-control"] == "no-cache"
        (tmp_path / "frontend_dist" / "index.html").write_text("<!doctype html><html><body>new-build</body></html>")
        updated = client.get(path, headers={"If-None-Match": etag})
        assert updated.status_code == 200
        assert "new-build" in updated.text
        assert updated.headers["etag"] != etag
        assert updated.headers["cache-control"] == "no-cache"
        assets = tmp_path / "frontend_dist" / "assets"
        assets.mkdir()
        (assets / "index-hashed.js").write_text("export const build = 'new';")
        asset = client.get("/client/assets/index-hashed.js")
        assert asset.status_code == 200
        assert "cache-control" not in asset.headers


@pytest.mark.parametrize('denominator,length,quarters', [(4, 4, 4), (8, 6, 3)])
@pytest.mark.parametrize('source', ['midiFile', 'score'])
def test_meter_triplets_export_at_the_same_times_in_both_csd_modes(tmp_path, denominator, length, quarters, source):
    payload = _performance_csd_export_payload()
    payload['eventSource'] = source
    payload['sequencerConfig'].update(playback_end_step=quarters * 8, tracks=[{
        'track_id': 'triplets', 'midi_channel': 1, 'length_beats': length,
        'timing': {'tempo_bpm': 120, 'meter_denominator': denominator, 'steps_per_beat': 3, 'beat_unit': 'meter'},
        'pads': [{'pad_index': 0, 'length_beats': length, 'steps': [60] * (length * 3)}],
    }])
    with _client(tmp_path) as client:
        response = client.post('/api/bundles/export/performance-csd', json=payload)
        assert response.status_code == 200, response.text
        with zipfile.ZipFile(BytesIO(response.content)) as archive:
            if source == 'midiFile':
                midi = archive.read('Offline_Export/Offline_Export.mid')
                attacks = [tick for tick, msg in _midi_messages_with_absolute_ticks(midi) if msg.type == 'note_on' and msg.velocity > 0]
                ticks = mido.MidiFile(file=BytesIO(midi)).ticks_per_beat
                assert attacks == [i * ticks * 4 / denominator / 3 for i in range(length * 3)]
            else:
                csd = archive.read('Offline_Export/Offline_Export.csd').decode()
                rows = [line.split() for line in csd.splitlines() if line.startswith('i 1 ')]
                assert len(rows) == length * 3
                assert [float(row[2]) for row in rows] == pytest.approx([i * 2 / denominator / 3 for i in range(length * 3)], abs=5e-7)


def test_session_meter_discriminator_and_capacity_are_validated(tmp_path):
    from backend.app.models.sequencer_constants import TRANSPORT_STEPS_PER_BEAT

    with _client(tmp_path) as client:
        session = _create_running_session(client, patch_name='Meter API')
        base = f'/api/sessions/{session}/sequencer/config'
        payload = {'tracks': [{'track_id': 'bass', 'length_beats': 4, 'timing': {'steps_per_beat': 3, 'meter_denominator': 8}}]}
        legacy = client.put(base, json=payload)
        assert legacy.status_code == 200, legacy.text
        assert legacy.json()['tracks'][0]['timing']['beat_unit'] == 'quarter'
        payload['tracks'][0]['timing']['beat_unit'] = 'meter'
        payload["timing"] = {"tempo_bpm": 137, "steps_per_beat": 2}
        controller_timing = {"meter_denominator": 8, "meter_numerator": 5, "steps_per_beat": 6,
                             "beat_unit": "meter", "beat_rate_numerator": 3, "beat_rate_denominator": 2}
        payload["controller_tracks"] = [{"track_id": "filter", "controller_number": 74, "timing": controller_timing}]
        status = client.put(base, json=payload).json()
        assert status["tracks"][0]["step_count"] == 12
        assert status["tracks"][0]["timing"]["beat_unit"] == "meter"
        assert status["timing"]["tempo_bpm"] == 137
        assert status["timing"]["steps_per_beat"] == TRANSPORT_STEPS_PER_BEAT
        assert status["tracks"][0]["timing"]["steps_per_beat"] == 3
        assert status["controller_tracks"][0]["timing"] == {**controller_timing, "tempo_bpm": 137}
        invalid = {'controller_tracks': [{'track_id': 'cc', 'controller_number': 74, 'length_beats': 4,
            'timing': {'steps_per_beat': 6, 'beat_unit': 'meter'}, 'pads': [{'pad_index': 1, 'length_beats': 32}]}]}
        response = client.put(base, json=invalid)
        assert response.status_code == 422
        assert '128 steps' in response.text
        invalid['controller_tracks'][0]['timing']['steps_per_beat'] = 4
        assert client.put(base, json=invalid).status_code == 200


def test_repeated_note_preparation_applies_edits_without_sharing_playback_state(tmp_path):
    with _client(tmp_path) as client:
        session_id = _create_running_session(client, patch_name='Cached note preparation')
        base = f'/api/sessions/{session_id}/sequencer'
        payload = {'tracks': [{'track_id': 'lead', 'velocity': 93, 'length_beats': 1,
            'pads': [{'pad_index': 0, 'steps': [{'note': 60, 'ratchets': 2}]},
                     {'pad_index': 1, 'steps': [67]}]}]}
        response = client.put(base + '/config', json=payload)
        assert response.status_code == 200, response.text
        sequencer = client.app.state.container.session_service._sessions[session_id].sequencer
        original = sequencer._config.tracks['lead']
        assert client.post(base + '/tracks/lead/queue-pad', json={'pad_index': 1}).status_code == 200
        payload['tracks'][0]['pads'][0]['steps'][0].update(note=62, velocity=57, ratchets=3)
        response = client.put(base + '/config', json=payload)
        assert response.status_code == 200, response.text
        edited = sequencer._config.tracks['lead']
        assert edited.pads[0].steps[0].notes == (62,)
        assert edited.pads[0].steps[0].velocity == 57
        assert len(edited.pads[0].ratchet_strikes[0]) == 3
        assert original.pads[0].steps[0].notes == (60,)
        assert original.pads[0].steps[0].velocity == 93
        assert len(original.pads[0].ratchet_strikes[0]) == 2
        assert edited.pads[1] == original.pads[1]
        # Revisit the first cached configuration after playback state has changed.
        payload['tracks'][0]['pads'][0]['steps'][0] = {'note': 60, 'ratchets': 2}
        response = client.put(base + '/config', json=payload)
        assert response.status_code == 200, response.text
        restored = sequencer._config.tracks['lead']
        assert restored is not original
        assert restored.pads[0] == original.pads[0]


def test_native_ksmps_one_live_edit_arriving_during_render_keeps_next_sample_boundary(tmp_path, monkeypatch):
    from concurrent.futures import ThreadPoolExecutor
    import threading

    import numpy as np
    from backend.tests.csound_test_support import load_patch_fixture

    with _client(tmp_path) as client:
        monkeypatch.setenv("VISUALCSOUND_FORCE_MOCK_ENGINE", "false")
        patch = load_patch_fixture("midi_legato")
        saved = client.post("/api/patches", json=patch.model_dump(mode="json"))
        assert saved.status_code == 201, saved.text
        created = client.post("/api/sessions", json={"patch_id": saved.json()["id"], "engine_config": {"ksmps": 1}})
        assert created.status_code == 201, created.text
        base = f"/api/sessions/{created.json()['session_id']}"
        assert client.post(base + "/compile").status_code == 200
        assert client.post(base + "/start").status_code == 200
        config = {"timing": {"tempo_bpm": 120}, "playback_end_step": 64,
                  "tracks": [{"track_id": "lead", "length_beats": 1,
                              "pads": [{"pad_index": 0, "length_beats": 1,
                                        "steps": [{"note": 60, "hold": True}]}]}]}
        started = client.post(base + "/sequencer/start", json={"config": config})
        assert started.status_code == 200, started.text
        service = client.app.state.container.session_service
        runtime = service._sessions[created.json()["session_id"]]
        worker, sequencer = runtime.worker, runtime.sequencer
        assert worker.backend == "ctcsound" and worker.runtime_ksmps == 1
        engine = worker._csound

        def tick(_, sample):
            tempo = sequencer.advance_render_block(sample_rate=48000, ksmps=1, block_start_sample=sample)
            service._ensure_midi_router(runtime).advance_render_block(
                block_start_sample=sample, block_end_sample=sample + 1, sample_rate=48000, tempo_bpm=tempo)

        worker.render_blocks(block_count=2048, target_sample_rate=48000, before_block=tick)
        position = sequencer.status().transport_subunit
        paused, queued = threading.Event(), threading.Event()
        observed = []

        boundary_lock = worker._boundary_lock

        class NotifyingBoundaryLock:
            def __enter__(self):
                boundary_lock.acquire()

            def __exit__(self, *_args):
                pending = bool(worker._boundary_actions)
                boundary_lock.release()
                if pending:
                    queued.set()

        assert not worker._boundary_actions
        monkeypatch.setattr(worker, "_boundary_lock", NotifyingBoundaryLock())

        def during_render(index, sample):
            observed.append((sample, sequencer._config.timing.tempo_bpm))
            if index == 10:
                paused.set()  # This period has already checked the empty boundary queue.
                assert queued.wait(10), "prepared edit never reached the render queue"
            tick(index, sample)

        with ThreadPoolExecutor(max_workers=2) as threads:
            rendering = threads.submit(worker.render_blocks, block_count=512, target_sample_rate=48000,
                                       before_block=during_render)
            assert paused.wait(5)
            config["timing"]["tempo_bpm"] = 137
            editing = threads.submit(client.put, base + "/sequencer/config", json=config)
            rendered = rendering.result(timeout=15)
            response = editing.result(timeout=15)
        assert response.status_code == 200, response.text
        assert observed[:11] == [(2048 + n, 120) for n in range(11)]
        assert observed[11:] == [(2048 + n, 137) for n in range(11, 512)]
        assert worker._csound is engine and worker.render_sample_cursor == 2560
        assert sequencer.status().transport_subunit > position
        assert np.max(np.abs(np.frombuffer(rendered.pcm_f32le, dtype=np.float32))) > .00001

        async def failed_preparation(*_args, **_kwargs):
            raise RuntimeError("intentional preparation failure")

        monkeypatch.setattr(service._preparation, "prepare", failed_preparation)
        config["timing"]["tempo_bpm"] = 151
        assert client.put(base + "/sequencer/config", json=config).status_code == 500
        continued = worker.render_blocks(block_count=512, target_sample_rate=48000, before_block=tick)
        assert worker._csound is engine and sequencer.status().timing.tempo_bpm == 137
        assert continued.engine_sample_start == 2560
        assert np.max(np.abs(np.frombuffer(continued.pcm_f32le, dtype=np.float32))) > .00001


def test_selected_playback_kernel_preserves_queued_pad_boundary_over_pcm_api(tmp_path, monkeypatch):
    from backend.app.services import sequencer_playback
    from backend.tests.api_test_support import _BrowserClockRenderDriver

    with _client(tmp_path) as client:
        session_id = _create_running_session(client, patch_name="Playback kernel boundary")
        base = f"/api/sessions/{session_id}/sequencer"
        payload = {"playback_end_step": 64, "tracks": [{"track_id": "lead", "length_beats": 1,
            "pads": [{"pad_index": 0, "length_beats": 1,
                      "steps": [{"note": 60, "ratchets": 4, "timing_offset_percent": -25}]},
                     {"pad_index": 1, "length_beats": 1, "steps": [67]}]}]}
        assert client.put(base + "/config", json=payload).status_code == 200
        assert client.post(base + "/start", json={"position_step": 0}).status_code == 200
        assert client.post(base + "/tracks/lead/queue-pad", json={"pad_index": 1}).status_code == 200
        sequencer = client.app.state.container.session_service._sessions[session_id].sequencer
        selected = sequencer.advance_render_block.__func__
        assert selected is sequencer_playback.kernel.advance_render_block
        # Selection is fixed before playback, even if the environment changes.
        monkeypatch.setenv("VISUALCSOUND_SEQUENCER_IMPLEMENTATION", "invalid-after-start")
        with _BrowserClockRenderDriver(client, session_id, block_count=16) as driver:
            driver.pump_for(0.4)
            assert sequencer._config.tracks["lead"].active_pad == 0
            driver.pump_for(0.2)
            assert sequencer._config.tracks["lead"].active_pad == 1
            assert sequencer._config.tracks["lead"].queued_pad is None
        assert sequencer.advance_render_block.__func__ is selected


def test_legacy_meter_roundtrips_storage_app_state_and_native_bundle_once(tmp_path):
    cases = json.loads((Path(__file__).parent / 'fixtures/sequencers/timing_migration.json').read_text())
    config, expected = cases[0]['input'], cases[0]['expected']
    with _client(tmp_path) as client:
        saved = client.post('/api/performances', json={'name': 'Legacy timing', 'config': config})
        assert saved.status_code == 201
        assert saved.json()['config'] == expected
        assert client.get(f'/api/performances/{saved.json()["id"]}').json()['config'] == expected
        state = client.put('/api/app-state', json={'state': cases[1]['input']})
        assert state.status_code == 200, state.text
        assert state.json()['state'] == cases[1]['expected']
        bundle = _performance_csd_export_payload()['performanceExport']
        bundle['performance']['config'] = config
        exported = client.post('/api/bundles/export/performance', json=bundle)
        assert exported.status_code == 200, exported.text
        content = exported.json()
        assert content['version'] == 1
        assert content['performance']['config'] == expected


def test_compile_running_session_preserves_active_artifact(tmp_path):
    with _client(tmp_path) as client:
        session_id = _create_running_session(client)
        runtime = client.app.state.container.session_service._sessions[session_id]
        artifact = runtime.compile_artifact
        response = client.post(f"/api/sessions/{session_id}/compile")
        assert response.status_code == 409
        assert runtime.worker.is_running
        assert runtime.compile_artifact is artifact
        assert runtime.state.value == "running"


def test_export_rejects_large_absolute_start_before_estimating(tmp_path, monkeypatch):
    def estimate(*_):
        raise AssertionError("Invalid absolute range reached the event estimator")
    monkeypatch.setattr(PerformanceCsdExportRequest, "_estimate_offline_midi_event_count", estimate)
    payload = _performance_csd_export_payload()
    payload["sequencerConfig"].update(playback_start_step=10**12, playback_end_step=10**12 + 1)
    with _client(tmp_path) as client:
        response = client.post("/api/bundles/export/performance-csd", json=payload)
        assert response.status_code == 422
        assert "absolute end" in response.text


def _transactional_import_zip():
    patch = _minimal_patch_payload(name="Imported")
    patch["sourcePatchId"] = "source"
    patch["graph"]["ui_layout"] = {"sfload_nodes": {"asset": {"sampleAsset": {"stored_name": "import.sf2"}}}}
    archive = BytesIO()
    with zipfile.ZipFile(archive, "w") as output:
        output.writestr("instrument.json", json.dumps(patch))
        output.writestr("audio/import.sf2", b"RIFF fake test soundfont")
    return archive.getvalue()


def test_large_performance_json_round_trip(tmp_path):
    config = {"parts": ["x" * (32 * 1024)] * 640}
    performance = {"name": "Large song", "config": config}
    payload = {"format": "orchestron.performance", "performance": performance}
    with _client(tmp_path) as client:
        exported = client.post("/api/bundles/export/performance", json=payload)
        assert exported.status_code == 200, exported.text[:500]
        assert len(exported.content) > 20 * 1024 * 1024
        preview = client.post("/api/bundles/import/expand?preview=true", content=exported.content)
        assert preview.status_code == 200, preview.text[:500]
        plan = {"performance": {"type": "create", "payload": preview.json()["performance"]}}
        result = client.post(
            "/api/bundles/import/commit",
            files={"bundle": ("song.orch.json", exported.content)},
            data={"plan": json.dumps(plan)},
        )
        assert result.status_code == 200, result.text[:500]
        saved_id = result.json()["performance"]["id"]
        saved = client.get(f"/api/performances/{saved_id}").json()
        assert saved["config"]["parts"] == config["parts"]
        recovery = client.put("/api/app-state", json={"state": {"version": 1, "performance": saved}})
        assert recovery.status_code == 200, recovery.text[:500]


def test_import_plan_metadata_does_not_reduce_bundle_budget(tmp_path, monkeypatch):
    performance = {"name": "Song", "config": {}}
    payload = {"format": "orchestron.performance", "performance": performance}
    with _client(tmp_path) as client:
        exported = client.post("/api/bundles/export/performance", json=payload)
        assert exported.status_code == 200
        monkeypatch.setattr(client.app.state.container.settings, "bundle_import_json_max_bytes", len(exported.content))
        renamed = {**exported.json()["performance"], "name": "Renamed" * 16}
        plan = json.dumps({"performance": {"type": "create", "payload": renamed}})
        assert len(plan.encode()) > len(exported.content)
        result = client.post(
            "/api/bundles/import/commit",
            files={"bundle": ("song.orch.json", exported.content)},
            data={"plan": plan},
        )
        assert result.status_code == 200, result.text


def test_native_export_respects_lower_performance_storage_limit(tmp_path):
    performance = {"name": "Song", "config": {"notes": "x" * 512}}
    with _client(tmp_path, performance_config_max_bytes=256) as client:
        result = client.post("/api/bundles/export/performance", json={
            "format": "orchestron.performance", "performance": performance,
        })
        assert result.status_code == 422
        assert "config exceeds maximum persisted JSON size" in result.text


def test_import_preview_does_not_store_assets_and_commit_is_atomic(tmp_path):
    archive = _transactional_import_zip()
    with _client(tmp_path) as client:
        assets = tmp_path / "gen_audio_assets"
        preview = client.post("/api/bundles/import/expand?preview=true", content=archive)
        assert preview.status_code == 200, preview.text
        assert not list(assets.iterdir())
        plan = {"patches": [{"id": "imported", "sourcePatchId": "source", "type": "create", "name": "Imported"}],
                "performance": {"type": "update", "performanceId": "missing", "payload": {"name": "Song", "config": {}}}}
        response = client.post("/api/bundles/import/commit", files={"bundle": ("instrument.zip", archive)},
                               data={"plan": json.dumps(plan)})
        assert response.status_code == 404, response.text
        assert client.get("/api/patches").json() == []
        assert not list(assets.iterdir())
        del plan["performance"]
        response = client.post("/api/bundles/import/commit", files={"bundle": ("instrument.zip", archive)},
                               data={"plan": json.dumps(plan)})
        assert response.status_code == 200, response.text
        assert response.json()["patches"][0]["id"] == "imported"
        assert (assets / "import.sf2").exists()
        assert client.get("/api/patches/imported").status_code == 200


@pytest.mark.parametrize("invalid", ["duplicate", "malformed"])
def test_import_rejects_invalid_definitions_before_assets(tmp_path, invalid):
    definition = {**_minimal_patch_payload(name="Valid"), "sourcePatchId": "same"}
    definitions = [definition, definition if invalid == "duplicate" else {"name": "Broken"}]
    with _client(tmp_path) as client:
        response = client.post("/api/bundles/import/expand", json={"patch_definitions": definitions})
        assert response.status_code == 400
        assert list((tmp_path / "gen_audio_assets").iterdir()) == []


def test_offline_export_does_not_replace_the_process_clock(tmp_path, monkeypatch):
    import time
    from backend.app.services.sequencer_runtime import SessionSequencerRuntime
    original = SessionSequencerRuntime._perform_subunit_event
    clock = time.perf_counter
    observed = []

    def observe(self, *args, **kwargs):
        observed.append(time.perf_counter is clock)
        return original(self, *args, **kwargs)

    monkeypatch.setattr(SessionSequencerRuntime, "_perform_subunit_event", observe)
    with _client(tmp_path) as client:
        response = client.post("/api/bundles/export/performance-csd", json=_performance_csd_export_payload())
        assert response.status_code == 200, response.text
    assert observed and all(observed)


def test_export_validation_leaves_audio_event_loop_available(tmp_path, monkeypatch):
    import threading
    from concurrent.futures import ThreadPoolExecutor
    entered, release = threading.Event(), threading.Event()
    original = PerformanceCsdExportRequest._estimate_offline_midi_event_count

    def paused(self, *args):
        entered.set()
        assert release.wait(5)
        return original(self, *args)

    monkeypatch.setattr(PerformanceCsdExportRequest, "_estimate_offline_midi_event_count", paused)
    with _client(tmp_path) as client, ThreadPoolExecutor(max_workers=2) as requests:
        session_id = _create_running_session(client)
        exporting = requests.submit(client.post, "/api/bundles/export/performance-csd", json=_performance_csd_export_payload())
        assert entered.wait(5)
        try:
            status = requests.submit(client.get, f"/api/sessions/{session_id}/sequencer/status")
            assert status.result(timeout=2).status_code == 200
            assert not exporting.done()
        finally:
            release.set()
        assert exporting.result(timeout=5).status_code == 200


@pytest.mark.parametrize('field,value', [
    ('ratchets', 0), ('ratchets', 9), ('ratchets', 2.5), ('ratchets', True), ('ratchets', '4'),
    ('ratchet_end_velocity', -1), ('ratchet_end_velocity', 128), ('ratchet_end_velocity', 0.5),
    ('ratchet_end_velocity', False), ('ratchet_end_velocity', '40'),
])
def test_sequencer_api_rejects_invalid_ratchets(tmp_path: Path, field, value) -> None:
    with _client(tmp_path) as client:
        response = client.put('/api/sessions/unknown/sequencer/config', json={
            'tracks': [{'track_id': 'drumrow:drums:kick', 'pads': [{'pad_index': 0,
                'steps': [{'note': 36, field: value}]}]}]})
        assert response.status_code == 422
        assert field in response.text


@pytest.mark.parametrize('event_source', ['midiFile', 'score'])
def test_performance_exports_render_ratchets_and_velocity_ramps(tmp_path: Path, event_source: str) -> None:
    payload = _performance_csd_export_payload()
    payload['eventSource'] = event_source
    payload['performanceExport']['performance']['config']['version'] = 18
    payload['sequencerConfig']['tracks'][0]['pads'][0]['steps'] = [
        {'note': 60, 'velocity': 100, 'ratchets': 4, 'ratchet_end_velocity': 40}, None, None, None]
    with _client(tmp_path) as client:
        response = client.post('/api/bundles/export/performance-csd', json=payload)
        assert response.status_code == 200, response.text
        with zipfile.ZipFile(BytesIO(response.content)) as archive:
            if event_source == 'midiFile':
                events = [(tick, msg.velocity) for tick, msg in _midi_messages_with_absolute_ticks(
                    archive.read('Offline_Export/Offline_Export.mid')) if msg.type == 'note_on']
                assert events == [(0, 100), (30, 80), (60, 60), (90, 40)]
            else:
                csd = archive.read('Offline_Export/Offline_Export.csd').decode()
                events = [list(map(float, line.split()[2:])) for line in csd.splitlines() if line.startswith('i 1 ')]
                assert events == [[i * 0.03125, 0.03125, 60, velocity] for i, velocity in enumerate([100, 80, 60, 40])]


@pytest.mark.parametrize('archive_format', ['json', 'zip'])
def test_ratchets_survive_performance_app_state_and_native_bundles(tmp_path: Path, archive_format: str) -> None:
    payload = _performance_csd_export_payload()['performanceExport']
    config = payload['performance']['config']
    config.update(version=18, sequencer={'drummerTracks': [{'id': 'drums', 'pads': [{'rows': [
        {'rowId': 'kick', 'steps': [{'active': False, 'velocity': 100, 'ratchets': 8, 'ratchetEndVelocity': 0}]}]}]}]})
    with _client(tmp_path) as client:
        saved = client.post('/api/performances', json={'name': 'Ratchets', 'config': config})
        assert saved.status_code == 201
        actual = client.get(f'/api/performances/{saved.json()["id"]}').json()['config']
        assert actual['version'] == 18
        assert actual['sequencer'] == config['sequencer']
        state = {'version': 3, 'sequencer': config['sequencer']}
        assert client.put('/api/app-state', json={'state': state}).status_code == 200
        assert client.get('/api/app-state').json()['state']['sequencer'] == config['sequencer']
        response = client.post('/api/bundles/export/performance', json=payload)
        assert response.status_code == 200
        data = response.content
        if archive_format == 'zip':
            buffer = BytesIO()
            with zipfile.ZipFile(buffer, 'w') as archive:
                archive.writestr('ratchets.orch.json', data)
            data = buffer.getvalue()
        imported = client.post('/api/bundles/import/expand', content=data,
            headers={'Content-Type': 'application/octet-stream', 'X-File-Name': f'ratchets.orch.{archive_format}'})
        assert imported.status_code == 200
        assert imported.json()['performance']['config']['version'] == 18
        assert imported.json()['performance']['config']['sequencer'] == config['sequencer']


def test_ratchets_count_toward_export_event_limit_before_rendering(tmp_path: Path, monkeypatch) -> None:
    payload = _performance_csd_export_payload()
    track = payload['sequencerConfig']['tracks'][0]
    track['pads'][0]['steps'] = [{'note': 60, 'ratchets': 8}] * 4
    payload['sequencerConfig']['controller_tracks'] = []
    payload['sequencerConfig']['playback_end_step'] = 8000
    payload['sequencerConfig']['tracks'] = [{**track, 'track_id': f'drumrow:drums:{i}'} for i in range(4)]
    def fail_export(*args, **kwargs):
        raise AssertionError('oversized export must be rejected before rendering')
    monkeypatch.setattr(PerformanceExportService, 'build_performance_csd_archive', fail_export)
    with _client(tmp_path) as client:
        response = client.post('/api/bundles/export/performance-csd', json=payload)
    assert response.status_code == 422
    assert 'too many MIDI events' in response.text


def test_midi_legato_opcode_and_saved_graph_compile(tmp_path: Path) -> None:
    from backend.tests.csound_test_support import load_patch_fixture
    patch = load_patch_fixture('midi_legato')
    payload = patch.model_dump(mode='json', exclude={'id', 'created_at', 'updated_at'})
    with _client(tmp_path) as client:
        opcode = next(item for item in client.get('/api/opcodes').json() if item['name'] == 'midi_legato')
        assert opcode['inputs'] == []
        assert [(p['id'], p['signal_type']) for p in opcode['outputs']] == [('kfreq', 'k'), ('kvelocity', 'k')]
        assert opcode['documentation_url'] == 'https://csound.com/docs/manual/release.html'
        assert 'virtual' in opcode['tags']
        saved = client.post('/api/patches', json=payload)
        assert saved.status_code == 201, saved.text
        identity = saved.json()['id']
        session = client.post('/api/sessions', json={'patch_id': identity}).json()
        compiled = client.post(f"/api/sessions/{session['session_id']}/compile")
        assert compiled.status_code == 200, compiled.text
        assert 'VCS_LEGATO_PHRASE:' in compiled.json()['orc']
        reloaded = client.get('/api/patches/' + identity).json()
        assert reloaded['graph'] == saved.json()['graph']
        assert reloaded['instrument_type'] == 'melody'


@pytest.mark.parametrize('event_source', ['midiFile', 'score'])
def test_midi_legato_performance_csd_export_uses_note_collectors(tmp_path: Path, event_source: str) -> None:
    from backend.tests.csound_test_support import load_patch_fixture
    payload = _performance_csd_export_payload()
    payload['eventSource'] = event_source
    payload['performanceExport']['patch_definitions'][0]['graph'] = load_patch_fixture('midi_legato').graph.model_dump(mode='json')
    with _client(tmp_path) as client:
        response = client.post('/api/bundles/export/performance-csd', json=payload)
        assert response.status_code == 200, response.text
        with zipfile.ZipFile(BytesIO(response.content)) as archive:
            csd = archive.read('Offline_Export/Offline_Export.csd').decode()
            assert 'ksmps = 1' in csd
            assert 'VCS_LEGATO_PHRASE:' in csd
            assert 'vcs_legato_adsr' in csd
            if event_source == 'midiFile':
                assert 'massign 1, 2' in csd
                assert 'Offline_Export/Offline_Export.mid' in archive.namelist()
            else:
                score = csd.split('<CsScore>')[1]
                assert 'i 1 ' in score
                assert 'i 2 ' not in score
                assert 'iSerial = (p6 > 0 ? p6 : iSerial)' in csd


def test_physical_guitar_opcodes_and_saved_graph_compile(tmp_path: Path) -> None:
    from backend.tests.csound_test_support import load_patch_fixture
    patch = load_patch_fixture('steel_string_waveguide')
    payload = patch.model_dump(mode='json', exclude={'id', 'created_at', 'updated_at'})
    with _client(tmp_path) as client:
        catalog = {s['name']: s for s in client.get('/api/opcodes').json()}
        assert catalog['mode']['documentation_url'] == 'https://csound.com/docs/manual/mode.html'
        assert catalog['instance_noise']['documentation_url'] == 'https://csound.com/docs/manual/rnd31.html'
        assert [(p['id'], p['signal_type']) for p in catalog['instance_noise']['outputs']] == [('aout', 'a'), ('iseed', 'i')]
        assert [p['id'] for p in catalog['waveguide_string']['outputs']] == ['astring', 'abridge']
        assert catalog['mode']['inputs'][1]['accepted_signal_types'] == ['a', 'k', 'i']
        saved = client.post('/api/patches',json=payload)
        assert saved.status_code == 201, saved.text
        identity = saved.json()['id']
        session = client.post('/api/sessions',json={'patch_id':identity}).json()
        compiled = client.post(f"/api/sessions/{session['session_id']}/compile")
        assert compiled.status_code == 200, compiled.text
        assert compiled.json()['orc'].count('opcode vcs_waveguide_string,') == 1
        assert compiled.json()['orc'].count('opcode vcs_wg_dc,') == 1
        assert 'aOutput dcblock aInput, iDC' in compiled.json()['orc']
        assert client.get('/api/patches/'+identity).json()['graph'] == saved.json()['graph']
        controls = [n for n in saved.json()['graph']['nodes'] if n['opcode'] == 'perf_controller']
        assert len(controls) == 8


@pytest.mark.parametrize('event_source', ['midiFile', 'score'])
@pytest.mark.parametrize("subfolder", [True, False])
def test_waveguide_performance_csd_export_shares_udos(tmp_path: Path, event_source: str, subfolder: bool) -> None:
    from backend.tests.csound_test_support import load_patch_fixture
    from backend.tests.test_performance_csd_selection import add_instrument
    payload = _performance_csd_export_payload()
    payload['eventSource'] = event_source
    if not subfolder:  # Exercise the default as well as the explicit flat option.
        payload["samplesInSubfolder"] = False
    definition = payload['performanceExport']['patch_definitions'][0]
    definition['graph'] = load_patch_fixture('steel_string_waveguide').graph.model_dump(mode='json')
    add_instrument(payload, "second-guitar", 2, patch=definition)
    add_instrument(payload, "unused", 3, patch={"graph": load_patch_fixture("almost_dx7").graph.model_dump(mode="json")})
    tracks = payload["sequencerConfig"]["tracks"]
    tracks.append({**tracks[0], "track_id": "second-track", "midi_channel": 2})
    with _client(tmp_path) as client:
        response = client.post('/api/bundles/export/performance-csd',json=payload)
        assert response.status_code == 200, response.text
        with zipfile.ZipFile(BytesIO(response.content)) as archive:
            csd = archive.read('Offline_Export/Offline_Export.csd').decode()
            directory = "assets/" if subfolder else ""
            opcodes = ["vcs_wg_dc", "vcs_wg_rail", "vcs_waveguide_string"]
            includes = [f'#include "{directory}{opcode}.udo"' for opcode in opcodes]
            assert [line for line in csd.splitlines() if line.startswith("#include")] == includes
            assert sorted(name for name in archive.namelist() if name.endswith(".udo")) == sorted(
                f"Offline_Export/{directory}{opcode}.udo" for opcode in opcodes)
            for opcode in opcodes:
                body = archive.read(f"Offline_Export/{directory}{opcode}.udo").decode()
                assert body.startswith(f"opcode {opcode},") and body.rstrip().endswith("endop")
                assert f"opcode {opcode}," not in csd
            assert csd.count(" vcs_waveguide_string ") == 2
            assert 'ksmps = 1' in csd
            assert ' mode ' in csd


@pytest.mark.parametrize("fixture,values,defaults", [
    ("stereo_auto_wah_wah",
     {"saw_base": 300, "saw_range": 5, "saw_sensitivity": 4, "saw_integration": 100,
      "saw_resonance": .8, "saw_quantization": 7, "saw_transition": 15, "saw_link": 0},
     {"saw_base": 200, "saw_range": 4, "saw_sensitivity": 8, "saw_integration": 30,
      "saw_resonance": .65, "saw_quantization": 0, "saw_transition": 5, "saw_link": 1}),
    ("trance_gate", {"tg_attack": 3, "tg_release": 17, "tg_lfo_start": 7, "tg_lfo_end": 25,
                    "tg_lfo_time": 2.5, "tg_lfo_threshold": .7, "tg_stereo": .6,
                    "tg_gate_enabled": 0, "tg_gate_channel": 3, "tg_gate_controller": 0,
                    "tg_lfo_enabled": 1, "tg_lfo_channel": 5, "tg_lfo_controller": 127},
     {"tg_attack": 5, "tg_release": 10, "tg_lfo_start": 2, "tg_lfo_end": 16,
      "tg_lfo_time": 4, "tg_lfo_threshold": .5, "tg_stereo": 0,
      "tg_gate_enabled": 1, "tg_gate_channel": 16, "tg_gate_controller": 24,
      "tg_lfo_enabled": 1, "tg_lfo_channel": 16, "tg_lfo_controller": 29}),
    ("autopanner",
     dict(ap_tempo=137, ap_beats=1.375, ap_depth=.63, ap_3d=1, ap_orbit=-1,
          ap_az_beats=10, ap_az_center=-90, ap_az_depth=80, ap_az_phase=45,
          ap_el_beats=16, ap_el_center=-10, ap_el_depth=20, ap_el_phase=90,
          ap_dist_beats=30, ap_dist_center=4, ap_dist_depth=2, ap_dist_phase=180, ap_air=.7),
     dict(ap_tempo=120, ap_beats=4, ap_depth=1, ap_3d=0, ap_orbit=1,
          ap_az_beats=12, ap_az_center=0, ap_az_depth=90, ap_az_phase=0,
          ap_el_beats=8, ap_el_center=15, ap_el_depth=35, ap_el_phase=0,
          ap_dist_beats=24, ap_dist_center=2, ap_dist_depth=1, ap_dist_phase=0, ap_air=0)),
    ("stereo_moog_filter", {"smf_cutoff": 2500, "smf_resonance": .75, "smf_channel": 3},
     {"smf_cutoff": 1000, "smf_resonance": .3, "smf_channel": 16}),
    ("granular_capture",
     {"gc_channel": 3, "gc_cc_stutter": 40, "gc_cc_freeze": 41, "gc_cc_capture": 42, "gc_cc_granular": 43,
      "gc_slice": 250, "gc_grain": 100, "gc_density": 80, "gc_pitch": 12, "gc_spread": 1, "gc_mix": .5, "gc_output": -12},
     {"gc_channel": 16, "gc_cc_stutter": 20, "gc_cc_freeze": 21, "gc_cc_capture": 22, "gc_cc_granular": 23,
      "gc_slice": 125, "gc_grain": 50, "gc_density": 40, "gc_pitch": 0, "gc_spread": .5, "gc_mix": 1, "gc_output": -6}),
    ("tube_overdrive", {"tube_drive_db": 18, "tube_tone_hz": 4000, "tube_output_db": -6},
     {"tube_drive_db": 12, "tube_tone_hz": 6500, "tube_output_db": -3}),
    ("stereo_delay", {"sd_tempo": 137, "sd_beats": 1.375, "sd_feedback": 0.9, "sd_stereo": 1},
     {"sd_tempo": 120, "sd_beats": 4, "sd_feedback": 0.5, "sd_stereo": 0.5}),
    ("stereo_chorus", {"chorus_rate_multiplier": 10, "0712c97b-afbc-400f-8282-6e5508ed10fd": 0.1},
     {"chorus_rate_multiplier": 1, "0712c97b-afbc-400f-8282-6e5508ed10fd": 0.02}),
    ("stereo_flanger",
     {"sf_rate": 5, "sf_delay": 0.2, "sf_depth": 5, "sf_feedback": -0.9, "sf_phase": 180, "sf_mix": 1},
     {"sf_rate": 0.25, "sf_delay": 1, "sf_depth": 2, "sf_feedback": 0.5, "sf_phase": 90, "sf_mix": 0.5}),
    ("stereo_widener", {"sw_width": 2, "sw_mono": 1, "sw_delay": 30, "sw_output": 0},
     {"sw_width": 1.5, "sw_mono": 0, "sw_delay": 12, "sw_output": -6}),
    ("bit_crusher", {"bc_bits": 2, "bc_downsample": 64, "bc_drive": 24, "bc_mix": 0, "bc_output": -24},
     {"bc_bits": 8, "bc_downsample": 4, "bc_drive": 0, "bc_mix": 1, "bc_output": -6}),
    ("foldover", {"fo_fold": .75, "fo_symmetry": -.4, "fo_mix": .25},
     {"fo_fold": .5, "fo_symmetry": 0, "fo_mix": 1}),
    ("vocoder", {"voc_detail": 128, "voc_gain": -24, "voc_makeup": 24, "voc_output_ratio": 7.5, "voc_dry_wet": .01},
     {"voc_detail": 80, "voc_gain": -6, "voc_makeup": 3, "voc_output_ratio": 4, "voc_dry_wet": .0001}),
    ("harmonizer", {"hz_interval1": -24, "hz_interval2": 24, "hz_level1": 0, "hz_level2": 1, "hz_mix": 1, "hz_output": 0},
     {"hz_interval1": 7, "hz_interval2": 12, "hz_level1": 0.7, "hz_level2": 0.5, "hz_mix": 0.5, "hz_output": -6}),
    ("parametric_equalizer",
     {"d4c20b81-8b7c-4312-91b6-8997156f2ca2": -20, "eq_160_gain_db": 6,
      "cded9f16-e830-42d7-964f-d9bce78a3cd8": -4, "377a004c-dd56-4042-b647-29f60bc7880a": 20,
      "eq_2500_gain_db": 0, "eq_6300_gain_db": -8, "eq_16000_gain_db": 12},
     {"d4c20b81-8b7c-4312-91b6-8997156f2ca2": 0, "eq_160_gain_db": 0,
      "cded9f16-e830-42d7-964f-d9bce78a3cd8": 0, "377a004c-dd56-4042-b647-29f60bc7880a": 0,
      "eq_2500_gain_db": 0, "eq_6300_gain_db": 0, "eq_16000_gain_db": 0}),
])
def test_continuous_effect_native_roundtrip_and_instance_controls(tmp_path, fixture, values, defaults):
    """The example fixture remains a stereo continuous insert through native import."""
    from backend.app.models.export import ExportedPatchDefinition
    from backend.tests.csound_test_support import load_patch_fixture

    patch = load_patch_fixture(fixture)
    filename = f"{fixture}.orch.instrument.json"
    definition = ExportedPatchDefinition(sourcePatchId=patch.id, **patch.model_dump(exclude={"id"}))
    payload = definition.model_dump(mode="json", by_alias=True)
    with _client(tmp_path) as client:
        exported = client.post("/api/bundles/export/patch", json=payload)
        assert exported.status_code == 200, exported.text
        preview = client.post("/api/bundles/import/expand?preview=true", content=exported.content,
                              headers={"X-File-Name": filename})
        assert preview.status_code == 200, preview.text
        assert preview.json()["graph"] == payload["graph"]
        plan = {"patches": [{"id": "tube-import", "sourcePatchId": patch.id,
                             "type": "create", "name": patch.name}]}
        imported = client.post("/api/bundles/import/commit",
                               files={"bundle": (filename, exported.content)},
                               data={"plan": json.dumps(plan)})
        assert imported.status_code == 200, imported.text
        restored = client.get("/api/patches/tube-import").json()
        assert restored["always_on"] and restored["instrument_type"] == "continuous"
        assert restored["graph"] == payload["graph"]
        session = client.post("/api/sessions", json={"instruments": [
            {"id": "tube", "patch_id": "tube-import", "midi_channel": 0, "performance_controller_values": values},
        ]})
        assert session.status_code == 201, session.text
        compiled = client.post(f'/api/sessions/{session.json()["session_id"]}/compile')
        assert compiled.status_code == 200, compiled.text
        bindings = compiled.json()["manifest"]["performanceControllers"]["tube"]
        assert {key: item["value"] for key, item in bindings.items()} == values
        assert {key: item["default"] for key, item in bindings.items()} == defaults


@pytest.mark.parametrize("fixture,prefix,instrument_type", [
    ("ambient_rounded_sub", "ars", "bass"), ("ambient_wavetable_cloud", "awc", "melody"),
])
@pytest.mark.parametrize("event_source", ["midiFile", "score"])
def test_ambient_techno_native_persistence_and_csd_exports(tmp_path, fixture, prefix, instrument_type, event_source):
    from backend.app.models.export import ExportedPatchDefinition
    from backend.tests.csound_test_support import load_patch_fixture

    patch = load_patch_fixture(fixture)
    definition = ExportedPatchDefinition(sourcePatchId=patch.id, **patch.model_dump(exclude={"id"}))
    bundle = definition.model_dump(mode="json", by_alias=True)
    values = {prefix + "_channel": 3, prefix + "_tone": 1000, prefix + "_release": 1}
    config = dict(version=20, instruments=[
        dict(id="ambient", patchId=patch.id, midiChannel=1, performanceControllerValues=values),
    ], audioGraph=dict(masterId="$master", routes=[
        dict(id=side, sourceId="ambient", sourcePort=side, targetId="$master", targetPort=side)
        for side in ("left", "right")
    ]))
    payload = _performance_csd_export_payload()
    payload["eventSource"] = event_source
    performance = payload["performanceExport"]
    performance["patch_definitions"] = [bundle]
    performance["performance"]["config"] = config
    with _client(tmp_path) as client:
        exported = client.post("/api/bundles/export/patch", json=bundle)
        assert exported.status_code == 200, exported.text
        filename = fixture + ".orch.instrument.json"
        plan = {"patches": [{"id": patch.id, "sourcePatchId": patch.id, "type": "create", "name": patch.name}]}
        imported = client.post("/api/bundles/import/commit",
                               files={"bundle": (filename, exported.content)}, data={"plan": json.dumps(plan)})
        assert imported.status_code == 200, imported.text
        restored = client.get("/api/patches/" + patch.id).json()
        assert restored["graph"] == bundle["graph"]
        assert restored["instrument_type"] == instrument_type and not restored["always_on"]
        saved = client.post("/api/performances", json=dict(name="Ambient controls", config=config))
        assert saved.status_code == 201, saved.text
        assert client.get("/api/performances/" + saved.json()["id"]).json()["config"] == config
        session = client.post("/api/sessions", json={"instruments": [
            dict(id="ambient", patch_id=patch.id, midi_channel=1, performance_controller_values=values),
        ]})
        assert session.status_code == 201, session.text
        compiled = client.post(f"/api/sessions/{session.json()['session_id']}/compile")
        assert compiled.status_code == 200, compiled.text
        bindings = compiled.json()["manifest"]["performanceControllers"]["ambient"]
        defaults = {n.id: n.params["default"] for n in patch.graph.nodes if n.opcode == "perf_controller"}
        assert {key: item["value"] for key, item in bindings.items()} == {**defaults, **values}
        assert {key: item["default"] for key, item in bindings.items()} == defaults
        native = client.post("/api/bundles/export/performance", json=performance)
        assert native.status_code == 200, native.text
        expanded = client.post("/api/bundles/import/expand?preview=true", content=native.content,
                               headers={"X-File-Name": "ambient.orch.performance.json"})
        assert expanded.status_code == 200, expanded.text
        assert expanded.json()["performance"]["config"]["instruments"][0]["performanceControllerValues"] == values
        exported = client.post("/api/bundles/export/performance-csd", json=payload)
        assert exported.status_code == 200, exported.text
        with zipfile.ZipFile(BytesIO(exported.content)) as archive:
            csd = archive.read("Offline_Export/Offline_Export.csd").decode()
        assert "ksmps = 1" in csd and " ftgenonce " in csd
        code = "\n".join(orc_code_lines(csd.split("<CsInstruments>")[1].split("</CsInstruments>")[0]))
        assert (" ctrl7 " in code) == (event_source == "midiFile")
        if event_source == "score":
            assert "gk_vcs_score_cc[" in code


def test_tenor_saxophone_native_roundtrip_preserves_legato_and_controls(tmp_path):
    from backend.app.models.export import ExportedPatchDefinition
    from backend.tests.csound_test_support import load_patch_fixture

    patch = load_patch_fixture("tenor_saxophone")
    definition = ExportedPatchDefinition(sourcePatchId=patch.id, **patch.model_dump(exclude={"id"}))
    payload = definition.model_dump(mode="json", by_alias=True)
    values = dict(sax_tone=.3, sax_growl=.8, sax_squeal=0, sax_vibrato=1)
    with _client(tmp_path) as client:
        exported = client.post("/api/bundles/export/patch", json=payload)
        assert exported.status_code == 200, exported.text
        filename = "tenor.orch.instrument.json"
        preview = client.post("/api/bundles/import/expand?preview=true", content=exported.content,
                              headers={"X-File-Name": filename})
        assert preview.status_code == 200, preview.text
        assert preview.json()["graph"] == payload["graph"]
        plan = {"patches": [{"id": "tenor-import", "sourcePatchId": patch.id, "type": "create", "name": patch.name}]}
        imported = client.post("/api/bundles/import/commit", files={"bundle": (filename, exported.content)},
                               data={"plan": json.dumps(plan)})
        assert imported.status_code == 200, imported.text
        restored = client.get("/api/patches/tenor-import").json()
        assert restored["instrument_type"] == "melody" and not restored["always_on"] and not restored["is_template"]
        assert restored["graph"] == payload["graph"]
        session = client.post("/api/sessions", json={"instruments": [
            {"id": "tenor", "patch_id": "tenor-import", "midi_channel": 1, "performance_controller_values": values},
        ]})
        assert session.status_code == 201, session.text
        compiled = client.post(f'/api/sessions/{session.json()["session_id"]}/compile')
        assert compiled.status_code == 200, compiled.text
        bindings = compiled.json()["manifest"]["performanceControllers"]["tenor"]
        assert {key: item["value"] for key, item in bindings.items()} == values
        assert {key: item["default"] for key, item in bindings.items()} == dict(
            sax_tone=.5, sax_growl=.35, sax_squeal=.65, sax_vibrato=.2,
        )


@pytest.mark.parametrize("event_source", ["midiFile", "score"])
@pytest.mark.parametrize("fixture", ["stereo_delay", "parametric_equalizer", "stereo_flanger", "stereo_widener",
                                     "bit_crusher", "foldover", "harmonizer", "granular_capture", "granular_clouds",
                                     "stereo_moog_filter", "autopanner", "trance_gate", "stereo_auto_wah_wah"])
def test_continuous_effect_create_save_and_performance_exports(tmp_path, event_source, fixture):
    import re

    from backend.app.models.export import ExportedPatchDefinition
    from backend.tests.csound_test_support import load_patch_fixture
    from backend.tools.stereo_delay_audio import insert_graph, probe_source

    patch = load_patch_fixture(fixture)
    if fixture == "stereo_auto_wah_wah":
        values = dict(saw_base=300, saw_range=5, saw_sensitivity=4, saw_integration=100,
                      saw_resonance=.8, saw_quantization=7, saw_transition=15, saw_link=0)
        controls = [("Base cutoff (Hz)", 50, 2000, 200), ("Sweep range (octaves)", 0, 6, 4),
                    ("Sensitivity", .25, 32, 8), ("RMS integration time (ms)", 1, 1000, 30),
                    ("Resonance", 0, .95, .65), ("Quantization step (semitones)", 0, 24, 0),
                    ("Transition half-time (ms)", 1, 100, 5), ("Stereo Link", 0, 1, 1)]
    elif fixture == "trance_gate":
        values = dict(tg_attack=3, tg_release=17, tg_lfo_start=7, tg_lfo_end=25,
                      tg_lfo_time=2.5, tg_lfo_threshold=.7, tg_stereo=.6, tg_gate_enabled=0, tg_gate_channel=4,
                      tg_gate_controller=11, tg_lfo_enabled=1, tg_lfo_channel=8, tg_lfo_controller=39)
        controls = [("Attack half-time (ms)", 1, 500, 5), ("Release half-time (ms)", 1, 1000, 10),
                    ("Start frequency (Hz)", .1, 40, 2), ("End frequency (Hz)", .1, 40, 16),
                    ("Sweep time (s)", .01, 60, 4), ("Threshold", 0, 1, .5), ("Stereo", 0, 1, 0),
                    ("Enable direct gate MIDI", 0, 1, 1), ("Gate MIDI channel", 1, 16, 16), ("Gate CC", 0, 127, 24),
                    ("Enable LFO MIDI", 0, 1, 1), ("LFO MIDI channel", 1, 16, 16), ("LFO CC", 0, 127, 29)]
    elif fixture == "autopanner":
        values = dict(ap_tempo=137, ap_beats=1.375, ap_depth=.63, ap_3d=1, ap_orbit=-1, ap_air=.7)
        controls = [("Tempo (BPM)", 40, 180, 120), ("3D Binaural", 0, 1, 0),
                    ("Beats per cycle", .125, 16, 4), ("Depth", 0, 1, 1), ("Orbit (−1, 0, +1)", -1, 1, 1),
                    ("Beats per cycle", 2, 64, 12), ("Center (°)", -180, 180, 0),
                    ("Sweep depth (°)", 0, 180, 90), ("Phase (°)", 0, 360, 0),
                    ("Beats per cycle", 2, 64, 8), ("Center (°)", -40, 90, 15),
                    ("Depth (°)", 0, 65, 35), ("Phase (°)", 0, 360, 0),
                    ("Beats per cycle", 2, 64, 24), ("Center (m)", 1, 8, 2),
                    ("Depth (m)", 0, 4, 1), ("Phase (°)", 0, 360, 0), ("Air absorption", 0, 1, 0)]
    elif fixture == "stereo_moog_filter":
        values = dict(smf_cutoff=2500, smf_resonance=.75, smf_channel=3)
        controls = [("Cutoff (Hz)", 20, 20000, 1000), ("Resonance", 0, 1, .3),
                    ("MIDI Control Channel", 1, 16, 16)]
    elif fixture in {"granular_capture", "granular_clouds"}:
        values = {n.id: n.params["default"] for n in patch.graph.nodes if n.opcode == "perf_controller"}
        if fixture == "granular_clouds":
            values.update(cloud_sync=1, cloud_dry=-30, cloud_wet=42, cloud_scale=6)
        else:
            values.update(gc_channel=3, gc_cc_freeze=41, gc_pitch=12)
        controls = [(n.params['label'], n.params['min'], n.params['max'], n.params['default'])
                    for n in patch.graph.nodes if n.opcode == 'perf_controller']
    elif fixture == "stereo_delay":
        values = dict(sd_tempo=137, sd_beats=1.375, sd_feedback=0.9, sd_stereo=1)
        controls = [("Tempo (BPM)", 40, 180, 120), ("Beats", 1, 16, 4),
                    ("Feedback", 0, 0.9, 0.5), ("Stereo", 0, 1, 0.5)]
    elif fixture == "stereo_flanger":
        values = dict(sf_rate=5, sf_delay=0.2, sf_depth=5, sf_feedback=-0.9, sf_phase=180, sf_mix=1)
        controls = [("Rate (Hz)", 0.02, 5, 0.25), ("Delay (ms)", 0.2, 5, 1),
                    ("Depth (ms)", 0, 5, 2), ("Feedback", -0.9, 0.9, 0.5),
                    ("Stereo Phase (deg)", 0, 180, 90), ("Mix", 0, 1, 0.5)]
    elif fixture == "stereo_widener":
        values = dict(sw_width=2, sw_mono=1, sw_delay=30, sw_output=0)
        controls = [("Width", 0, 2, 1.5), ("Mono Widening", 0, 1, 0),
                    ("Delay (ms)", 1, 30, 12), ("Output (dB)", -24, 0, -6)]
    elif fixture == "bit_crusher":
        values = dict(bc_bits=2, bc_downsample=64, bc_drive=24, bc_mix=0, bc_output=-24)
        controls = [("Bit Depth", 2, 16, 8), ("Downsample Factor", 1, 64, 4),
                    ("Drive (dB)", 0, 24, 0), ("Mix", 0, 1, 1), ("Output (dB)", -24, 0, -6)]
    elif fixture == "foldover":
        values = dict(fo_fold=.75, fo_symmetry=-.4, fo_mix=.25)
        controls = [("Fold", 0, 1, .5), ("Symmetry", -1, 1, 0), ("Mix", 0, 1, 1)]
    elif fixture == "harmonizer":
        values = dict(hz_interval1=-24, hz_interval2=24, hz_level1=0, hz_level2=1, hz_mix=1, hz_output=0)
        controls = [("Voice 1 Interval (semitones)", -24, 24, 7), ("Voice 2 Interval (semitones)", -24, 24, 12),
                    ("Voice 1 Level", 0, 1, 0.7), ("Voice 2 Level", 0, 1, 0.5),
                    ("Mix", 0, 1, 0.5), ("Output (dB)", -24, 0, -6)]
    else:
        identities = [n.id for n in patch.graph.nodes if n.opcode == "perf_controller"]
        values = dict(zip(identities, [-20, 6, -4, 20, 0, -8, 12]))
        controls = [(label + " (dB)", -20, 20, 0)
                    for label in ["63 Hz", "160 Hz", "400 Hz", "1 kHz", "2.5 kHz", "6.3 kHz", "16 kHz"]]
    payload = _performance_csd_export_payload()
    payload["eventSource"] = event_source
    if fixture == "autopanner":
        payload["samplesInSubfolder"] = event_source == "midiFile"
    if fixture == "granular_clouds":
        payload["sequencerConfig"]["timing"]["tempo_bpm"] = 137
    performance = payload["performanceExport"]
    performance["patch_definitions"] = [
        ExportedPatchDefinition(sourcePatchId=p.id, **p.model_dump(exclude={"id"})).model_dump(mode="json", by_alias=True)
        for p in (probe_source(), patch)
    ]
    config = dict(version=19, instruments=[
        dict(id="source", patchId="stereo-delay-probe", midiChannel=0),
        dict(id="delay", patchId=patch.id, midiChannel=0, performanceControllerValues=values),
    ], audioGraph=insert_graph().model_dump(mode="json", by_alias=True))
    performance["performance"]["config"] = config
    with _client(tmp_path) as client:
        created = client.post("/api/patches", json=patch.model_dump(mode="json", exclude={"id", "created_at", "updated_at"}))
        assert created.status_code == 201, created.text
        restored = client.get(f'/api/patches/{created.json()["id"]}').json()
        assert restored["instrument_type"] == "continuous" and restored["always_on"]
        assert restored["graph"] == patch.graph.model_dump(mode="json", by_alias=True)
        listed = next(p for p in client.get("/api/patches").json() if p["id"] == restored["id"])
        assert [(c["label"], c["min"], c["max"], c["default"]) for c in listed["performance_controllers"]] == controls
        assert [c["scale"] for c in listed["performance_controllers"]] == [
            "logarithmic" if (fixture in {"stereo_flanger", "stereo_moog_filter"} and index == 0) or (fixture == "bit_crusher" and index == 1) or (fixture == "trance_gate" and index < 5) or (fixture == "stereo_auto_wah_wah" and index in {0, 2, 3, 6}) else "linear"
            for index in range(len(controls))
        ]
        saved = client.post("/api/performances", json=dict(name="Delay controls", config=config))
        assert saved.status_code == 201, saved.text
        assert client.get(f'/api/performances/{saved.json()["id"]}').json()["config"] == config
        native = client.post("/api/bundles/export/performance", json=performance)
        assert native.status_code == 200, native.text
        expanded = client.post("/api/bundles/import/expand?preview=true", content=native.content,
                               headers={"X-File-Name": "delay.orch.performance.json"})
        assert expanded.status_code == 200, expanded.text
        assert expanded.json()["performance"]["config"]["instruments"][1]["performanceControllerValues"] == values
        exported = client.post("/api/bundles/export/performance-csd", json=payload)
        assert exported.status_code == 200, exported.text
        with zipfile.ZipFile(BytesIO(exported.content)) as archive:
            csd = archive.read("Offline_Export/Offline_Export.csd").decode()
            if fixture == "trance_gate":
                gate = archive.read("Offline_Export/assets/vcs_swept_gate.udo").decode()
            if fixture == "autopanner":
                folder = "assets/" if payload["samplesInSubfolder"] else ""
                files = {f"{folder}hrtf-48000-{side}.dat" for side in ("left", "right")}
                assert {name for name in archive.namelist() if name.endswith(".dat")} == {
                    f"Offline_Export/{name}" for name in files
                }
                for name in files:
                    assert f'"{name}"' in csd
                    assert len(archive.read(f"Offline_Export/{name}")) == 188_416
                assert "KEMAR" in archive.read("Offline_Export/README.txt").decode()
                assert ".udo" not in csd
        assert "ksmps = 1" in csd
        if fixture == "stereo_auto_wah_wah":
            from backend.tests.csound_test_support import orc_code_lines
            code = "\n".join(orc_code_lines(csd.split("<CsInstruments>")[1].split("</CsInstruments>")[0]))
            assert code.count(" moogvcf ") == 2
            assert code.count(" rms ") == 2
            assert code.count(" portk ") == 2
            assert code.count(" interp ") == 2
            assert listed["performance_controllers"][-1]["controller_type"] == "bool"
        elif fixture == "trance_gate":
            assert csd.count('#include "assets/vcs_swept_gate.udo"') == 1
            assert (" ctrl7 " in csd) == (event_source == "midiFile")
            assert "setksmps 1" in gate and " follow2 " in csd
        elif fixture == "autopanner":
            from backend.tests.csound_test_support import orc_code_lines
            code = "\n".join(orc_code_lines(csd.split("<CsInstruments>")[1].split("</CsInstruments>")[0]))
            assert code.count(" poscil3 ") == 1
            assert code.count(" hrtfmove2 ") == 1
            assert code.count(" phasor ") == 3
            assert "opcode " not in code
        elif fixture == "stereo_moog_filter":
            from backend.tests.csound_test_support import orc_code_lines
            code = "\n".join(orc_code_lines(csd.split("<CsInstruments>")[1].split("</CsInstruments>")[0]))
            assert code.count("= tanh(a_smf_in_") == 2
            assert code.count(" moogvcf a_smf_limit_") == 2
            assert code.count(" moogvcf ") == 2
            assert (" ctrl7 " in code) == (event_source == "midiFile")
            assert ("initc7 " in code) == (event_source == "midiFile")
            if event_source == "score":
                assert code.count("init ((1) * 127 + 0.5)") == 2
        elif fixture == "granular_clouds":
            assert csd.count('#include "assets/vcs_granular_clouds.udo"') == 1
            assert 'vcs_cloud_bpm' not in csd
            assert any(' vcs_granular_clouds ' in line and line.endswith(', 137') for line in csd.splitlines())
        elif fixture == "granular_capture":
            assert csd.count('#include "assets/vcs_stereo_capture.udo"') == 1
            assert (" ctrl7 " in csd) == (event_source == "midiFile")
            if event_source == "score":
                assert "gk_vcs_score_cc[(int(limit(" in csd
        elif fixture == "stereo_delay":
            assert " flanger " in csd and " delay " in csd
        elif fixture == "stereo_flanger":
            from backend.tests.csound_test_support import orc_code_lines
            code = "\n".join(orc_code_lines(csd.split("<CsInstruments>")[1].split("</CsInstruments>")[0]))
            assert code.count(" flanger ") == 2 and code.count(" poscil3 ") == 2
        elif fixture == "stereo_widener":
            assert " delay " in csd
        elif fixture == "bit_crusher":
            assert csd.count(" fold ") == 2 and "floor(" in csd
        elif fixture == "foldover":
            assert all(c["update_mode"] == "live" for c in listed["performance_controllers"])
            assert csd.count(" mirror ") == 2 and csd.count(" ntrpol ") == 2
        elif fixture == "harmonizer":
            assert csd.count(" pvscale ") == 4 and csd.count(" pvsynth ") == 4
        else:
            assert csd.count(" pareq ") == 14
            assert csd.count("ampdb(") == 28
        initial_values = {channel: float(value) for value, channel in
                          re.findall(r'chnset (-?[\d.]+), "(__vcs_perf_[^"]+)"', csd)}
        for identity, value in values.items():
            safe_identity = identity.replace("-", "_")
            channel = re.search(rf'i_{safe_identity}_iout_\d+ chnget "([^"]+)"', csd)
            assert channel is not None
            assert initial_values[channel[1]] == value


@pytest.mark.parametrize('field,value', [
    ('strum_direction', 'alternate'), ('strum_direction', 1),
    ('strum_spread_percent', -1), ('strum_spread_percent', 101),
    ('strum_spread_percent', 1.5), ('strum_spread_percent', True), ('strum_spread_percent', '40'),
])
def test_sequencer_api_rejects_invalid_strum(tmp_path: Path, field, value) -> None:
    with _client(tmp_path) as client:
        response = client.put('/api/sessions/unknown/sequencer/config', json={
            'tracks': [{'track_id': 'lead', 'pads': [{'pad_index': 0,
                'steps': [{'note': [60, 64, 67], field: value}]}]}]})
        assert response.status_code == 422
        assert field in response.text


def test_sequencer_api_rejects_strum_ratchet_combination(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        response = client.put('/api/sessions/unknown/sequencer/config', json={
            'tracks': [{'track_id': 'lead', 'pads': [{'pad_index': 0,
                'steps': [{'note': [60, 64], 'ratchets': 2, 'strum_direction': 'up', 'strum_spread_percent': 100}]}]}]})
        assert response.status_code == 422
        assert 'Strumming' in response.text


def test_sequencer_api_rejects_ratchets_elsewhere_in_a_strumming_track(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        response = client.put('/api/sessions/unknown/sequencer/config', json={
            'tracks': [{'track_id': 'lead', 'pads': [
                {'pad_index': 0, 'steps': [{'note': [60, 64], 'strum_direction': 'up', 'strum_spread_percent': 100}]},
                {'pad_index': 1, 'steps': [{'note': 60, 'ratchets': 2}]},
            ]}]})
        assert response.status_code == 422
        assert 'Strumming' in response.text


@pytest.mark.parametrize('event_source', ['midiFile', 'score'])
def test_performance_exports_preserve_strum_endpoints_and_durations(tmp_path: Path, event_source: str) -> None:
    payload = _performance_csd_export_payload()
    payload['eventSource'] = event_source
    payload['performanceExport']['performance']['config']['version'] = 19
    payload['sequencerConfig']['tracks'][0]['pads'][0]['steps'] = [
        {'note': [60, 64, 67], 'velocity': 100, 'strum_direction': 'up', 'strum_spread_percent': 100}, 62, None, None]
    with _client(tmp_path) as client:
        response = client.post('/api/bundles/export/performance-csd', json=payload)
        assert response.status_code == 200, response.text
        with zipfile.ZipFile(BytesIO(response.content)) as archive:
            if event_source == 'midiFile':
                events = [(tick, msg.type, msg.note) for tick, msg in _midi_messages_with_absolute_ticks(
                    archive.read('Offline_Export/Offline_Export.mid')) if msg.type in {'note_on', 'note_off'}]
                assert [(tick, note) for tick, kind, note in events if kind == 'note_on'] == [(0, 60), (60, 64), (120, 67), (120, 62)]
                assert (180, 'note_off', 64) in events
                assert (240, 'note_off', 67) in events
            else:
                csd = archive.read('Offline_Export/Offline_Export.csd').decode()
                events = [list(map(float, line.split()[2:])) for line in csd.splitlines() if line.startswith('i 1 ')]
                assert sorted(events) == sorted([[0, .125, 60, 100], [.0625, .125, 64, 100],
                                                 [.125, .125, 67, 100], [.125, .125, 62, 100]])


@pytest.mark.parametrize('archive_format', ['json', 'zip'])
def test_strum_survives_performance_app_state_and_native_bundle(tmp_path: Path, archive_format: str) -> None:
    payload = _performance_csd_export_payload()['performanceExport']
    config = payload['performance']['config']
    config.update(version=19, sequencer={'tracks': [{'id': 'lead', 'pads': [{'steps': [
        {'note': None, 'chord': 'none', 'strumDirection': 'down', 'strumSpreadPercent': 100}]}]}]})
    with _client(tmp_path) as client:
        saved = client.post('/api/performances', json={'name': 'Strum', 'config': config})
        assert saved.status_code == 201
        assert client.get(f'/api/performances/{saved.json()["id"]}').json()['config'] == config
        state = {'version': 3, 'sequencer': config['sequencer']}
        assert client.put('/api/app-state', json={'state': state}).status_code == 200
        assert client.get('/api/app-state').json()['state']['sequencer'] == config['sequencer']
        exported = client.post('/api/bundles/export/performance', json=payload)
        assert exported.status_code == 200
        data = exported.content
        if archive_format == 'zip':
            buffer = BytesIO()
            with zipfile.ZipFile(buffer, 'w') as archive:
                archive.writestr('strum.orch.json', data)
            data = buffer.getvalue()
        imported = client.post('/api/bundles/import/expand', content=data,
            headers={'Content-Type': 'application/octet-stream', 'X-File-Name': f'strum.orch.{archive_format}'})
        assert imported.status_code == 200
        assert imported.json()['performance']['config']['sequencer'] == config['sequencer']


@pytest.mark.parametrize("mode", ["ftgen", "ftgenonce"])
def test_gen19_opcode_patch_round_trip_and_compile(tmp_path: Path, mode: str) -> None:
    rows = [{"partial": 0.5, "strength": -2, "phase": 270, "offset": 2}]
    config = {"routineNumber": 19, "mode": mode, "tableSize": 1024, "normalize": False, "gen19Partials": rows}
    with _client(tmp_path) as client:
        opcode = client.get("/api/opcodes/GEN").json()
        assert opcode["inputs"] == []
        assert opcode["outputs"][0]["id"] == "ift"
        assert opcode["outputs"][0]["signal_type"] == "i"
        assert opcode["documentation_url"].endswith("ScoreGenRef.html")
        assert "GEN19.html" in opcode["documentation_markdown"]
        created = client.post("/api/patches", json=_gen_meta_patch_payload(config))
        assert created.status_code == 201, created.text
        restored = client.get(f"/api/patches/{created.json()['id']}").json()
        assert restored["graph"]["ui_layout"]["gen_nodes"]["g1"] == config
        session = client.post("/api/sessions", json={"patch_id": created.json()["id"]}).json()
        compiled = client.post(f"/api/sessions/{session['session_id']}/compile")
        assert compiled.status_code == 200, compiled.text
        assert any(line.strip().endswith(f"{mode} 0, 0, 1024, -19, 0.5, -2, 270, 2") for line in orc_code_lines(compiled.json()["orc"]))


@pytest.mark.parametrize("overrides", [
    {"gen19Partials": []},
    {"gen19Partials": [{"partial": 0, "strength": 1, "phase": 0, "offset": 0}]},
    {"gen19Partials": [{"partial": -1, "strength": 1, "phase": 0, "offset": 0}]},
    {"gen19Partials": [{"partial": 1, "strength": "nan", "phase": 0, "offset": 0}]},
    {"gen19Partials": [{"partial": 1, "strength": 1, "phase": 0}]},
    {"gen19Partials": [{"partial": 1, "strength": 1, "phase": 0, "offset": 0}] * 129},
    {"tableSize": 1000},
])
def test_gen19_opcode_rejects_invalid_config_before_storage(tmp_path: Path, overrides) -> None:
    config = {"routineNumber": 19, "tableSize": 1024, **overrides}
    with _client(tmp_path) as client:
        response = client.post("/api/patches", json=_gen_meta_patch_payload(config))
        assert response.status_code == 422, response.text


def test_gen19_opcode_allows_128_partials(tmp_path: Path) -> None:
    config = {"routineNumber": 19, "tableSize": 1025, "gen19Partials": [
        {"partial": i + 0.5, "strength": 0.1, "phase": 0, "offset": 0} for i in range(128)
    ]}
    with _client(tmp_path) as client:
        created = client.post("/api/patches", json=_gen_meta_patch_payload(config))
        assert created.status_code == 201, created.text
        session = client.post("/api/sessions", json={"patch_id": created.json()["id"]}).json()
        compiled = client.post(f"/api/sessions/{session['session_id']}/compile")
        assert compiled.status_code == 200, compiled.text
        line = next(line for line in orc_code_lines(compiled.json()["orc"]) if " ftgen " in line)
        assert len(line.split(",")) == 4 + MAX_GEN_ARGUMENT_COUNT


@pytest.mark.parametrize("size", [3, 4, 5])
def test_piano_roll_autochord_app_state_round_trip(tmp_path: Path, size: int) -> None:
    state = {"version": 3, "sequencer": {"pianoRolls": [
        {"id": "piano-1", "autoChordEnabled": True, "autoChordSize": size},
        {"id": "piano-2", "autoChordEnabled": False, "autoChordSize": 5},
    ]}}
    with _client(tmp_path) as client:
        assert client.put("/api/app-state", json={"state": state}).status_code == 200
        loaded = client.get("/api/app-state").json()["state"]
        assert loaded["sequencer"]["pianoRolls"] == state["sequencer"]["pianoRolls"]


def test_insert_bypass_live_updates_and_performance_native_app_state_round_trips(tmp_path: Path) -> None:
    from backend.tests.test_insert_bypass import export_payload

    exported = export_payload()["performanceExport"]
    config = exported["performance"]["config"]
    with _client(tmp_path) as client:
        for definition, binding in zip(exported["patch_definitions"], config["instruments"], strict=True):
            patch = client.post("/api/patches", json={"name": definition["name"], "graph": definition["graph"],
                                                   "always_on": definition.get("alwaysOn", False)})
            assert patch.status_code == 201, patch.text
            binding["patchId"] = patch.json()["id"]
            definition["sourcePatchId"] = binding["patchId"]
        created = client.post("/api/sessions", json={
            "instruments": [{"id": b["id"], "patch_id": b["patchId"], "midi_channel": b["midiChannel"]}
                            for b in config["instruments"]],
            "audio_graph": config["audioGraph"], "mixer": config["mixer"],
        })
        assert created.status_code == 201, created.text
        sid = created.json()["session_id"]
        assert client.post(f"/api/sessions/{sid}/start").status_code == 200
        url = f"/api/sessions/{sid}/mixer"
        assert client.get(url).json()["mixer"]["strips"]["first"]["bypass"] is True
        result = client.put(url, json={"revision": 0, "strips": {"first": {"bypass": False}}})
        assert result.status_code == 200, result.text
        assert result.json()["mixer"]["strips"]["first"]["bypass"] is False
        assert client.get(f"/api/sessions/{sid}").json()["state"] == "running"
        for identity in ("source", "$master"):
            invalid = client.put(url, json={"strips": {identity: {"bypass": True}}})
            assert invalid.status_code == 422, invalid.text
        assert client.get(url).json() == result.json()
        stale = client.put(url, json={"revision": 0, "strips": {"first": {"bypass": True}}})
        assert stale.status_code == 409
        with client.websocket_connect(f"/ws/sessions/{sid}/browser-clock") as ws:
            ws.send_json({"type": "claim_controller", "audio_context_sample_rate": 48000,
                          "queue_low_water_frames": 1024, "queue_high_water_frames": 2048, "max_blocks_per_request": 8})
            assert ws.receive_json()["type"] == "stream_config"
            ws.send_json({"type": "mixer_update", "request_id": "bypass", "controls": {
                "revision": 1, "strips": {"first": {"bypass": True}}}})
            ack = ws.receive_json()
            assert ack["type"] == "mixer_ack", ack
            assert ack["mixer"]["strips"]["first"]["bypass"] is True
        saved = client.post("/api/performances", json={"name": "Bypass comparison", "config": config})
        assert saved.status_code == 201, saved.text
        restored = client.get("/api/performances/" + saved.json()["id"]).json()["config"]
        assert restored["mixer"]["strips"]["first"]["bypass"] is True
        state = {"version": 3, "sequencerInstruments": config["instruments"],
                 "audioGraph": config["audioGraph"], "mixer": config["mixer"]}
        assert client.put("/api/app-state", json={"state": state}).status_code == 200
        assert client.get("/api/app-state").json()["state"]["mixer"]["strips"]["first"]["bypass"] is True
        native = client.post("/api/bundles/export/performance", json=exported)
        assert native.status_code == 200, native.text
        imported = client.post("/api/bundles/import/expand", content=native.content,
                               headers={"X-File-Name": "bypass.orch.json"})
        assert imported.status_code == 200, imported.text
        expanded = imported.json()
        assert expanded["performance"]["config"]["mixer"]["strips"]["first"]["bypass"] is True
        assert len(expanded["patch_definitions"]) == 3
        assert any(node["opcode"] == "a_mul" for node in expanded["patch_definitions"][1]["graph"]["nodes"])


def test_prepiano_opcode_api_schema(tmp_path):
    with _client(tmp_path) as client:
        response = client.get('/api/opcodes?category=physical_modeling')
        assert response.status_code == 200
        opcode = next(o for o in response.json() if o['name'] == 'prepiano')
        assert client.get('/api/opcodes/prepiano').json() == opcode
        assert opcode['documentation_url'] == 'https://csound.com/docs/manual/prepiano.html'
        assert [(p['id'], p['signal_type'], p['required'], p['default']) for p in opcode['inputs']] == [
            ('ifreq', 'i', True, 60), ('iNS', 'i', True, 3),
            ('iD', 'i', True, 10), ('iK', 'i', True, 1),
            ('iT30', 'i', True, 3), ('iB', 'i', True, 0.002),
            ('kbcl', 'k', True, 2), ('kbcr', 'k', True, 2),
            ('imass', 'i', True, 1), ('ihvfreq', 'i', True, 5000),
            ('iinit', 'i', True, -0.01), ('ipos', 'i', True, 0.09),
            ('ivel', 'i', True, 20), ('isfreq', 'i', True, 0),
            ('isspread', 'i', True, 0.1), ('irattles', 'i', False, 0),
            ('irubbers', 'i', False, 0),
        ]
        assert [(p['id'], p['signal_type']) for p in opcode['outputs']] == [('al', 'a'), ('ar', 'a')]
        icon = client.get('/api/opcodes/prepiano/icon', follow_redirects=False)
        assert icon.headers['location'] == opcode['icon']


def test_pvscale_opcode_api_schema(tmp_path):
    with _client(tmp_path) as client:
        opcode = next(o for o in client.get('/api/opcodes').json() if o['name'] == 'pvscale')
        assert opcode['documentation_url'] == 'https://csound.com/docs/manual/pvscale.html'
        assert [(p['id'], p['signal_type'], p['required']) for p in opcode['inputs']] == [
            ('fsigin', 'f', True), ('kscal', 'k', True), ('kkeepform', 'k', False),
            ('kgain', 'k', False), ('kcoefs', 'k', False)]
        assert opcode['outputs'][0]['signal_type'] == 'f'


@pytest.mark.parametrize("field,value", [("steps", [128]), ("steps", [-1]), ("steps", [1.5]),
    ("steps", [True]), ("steps", ["7"]), ("steps", [None] * 129),
    ("gate_percent", 0), ("gate_percent", 100), ("gate_percent", True),
    ("gate_steps", [128]), ("gate_steps", [True]), ("gate_steps", ["tie"]), ("gate_steps", [None] * 129),
    ("reset_value", -1), ("reset_value", 128), ("reset_value", True), ("controller_mode", "unknown")])
def test_controller_step_api_rejects_invalid_values(tmp_path: Path, field, value) -> None:
    track = {"track_id": "steps", "controller_number": 74, "controller_mode": "step", "pads": [{"pad_index": 0}]}
    (track["pads"][0] if field in ("steps", "gate_steps") else track)[field] = value
    with _client(tmp_path) as client:
        response = client.put("/api/sessions/validation/sequencer/config", json={"controller_tracks": [track]})
        assert response.status_code == 422


@pytest.mark.parametrize("source", ["midi", "score"])
def test_controller_step_csd_exports_compact_score_only_and_preserve_resets(tmp_path: Path, source) -> None:
    payload = _performance_csd_export_payload()
    # The explicit-channel reader also covers dynamic CC lookup fallback.
    payload["performanceExport"]["patch_definitions"][0]["graph"]["nodes"].append({
        "id": "reader", "opcode": "ctrl7", "params": {"ichan": 1, "ictlno": 1},
    })
    payload["eventSource"] = "midiFile" if source == "midi" else source
    payload["performanceExport"]["performance"]["config"]["version"] = 20
    track = payload["sequencerConfig"]["controller_tracks"][0]
    track.update(controller_mode="step", reset_value=12, target_channels=[1, 4])
    track["pads"][0]["steps"] = [None, 0, 64, 64]
    with _client(tmp_path) as client:
        response = client.post("/api/bundles/export/performance-csd", json=payload)
        assert response.status_code == 200, response.text
    with zipfile.ZipFile(BytesIO(response.content)) as archive:
        if source == "midi":
            midi = archive.read("Offline_Export/Offline_Export.mid")
            events = [(tick, message) for tick, message in _midi_messages_with_absolute_ticks(midi)
                      if message.type == "control_change" and message.control == 1]
            for channel in (0, 3):
                assert [message.value for _, message in events if message.channel == channel] == [12, 0, 64, 64, 12]
            assert events[-1][0] > events[-3][0]
        else:
            csd = archive.read("Offline_Export/Offline_Export.csd").decode()
            lines = [line.split() for line in csd.splitlines() if line.startswith("i 9000 ")]
            for channel in (1, 4):
                from backend.app.services.compiler_orchestra import OrchestraEmitter
                index = OrchestraEmitter.score_controller_index(channel, 1)
                assert [(float(parts[2]), int(parts[5])) for parts in lines if int(parts[4]) == index] == [
                    (0, 12), (.125, 0), (.25, 64), (.5, 12),
                ]


@pytest.mark.parametrize("mode", ["score", "interrupted", "short", "initc7", "midiFile"])
def test_csd_export_sequences_repeated_notes_and_gates_only_when_safe_and_smaller(tmp_path, mode):
    payload = _performance_csd_export_payload()
    payload["eventSource"] = "midiFile" if mode == "midiFile" else "score"
    nodes = payload["performanceExport"]["patch_definitions"][0]["graph"]["nodes"]
    nodes.append({"id": "reader", "opcode": "midictrl", "params": {"inum": 10}})
    if mode == "initc7":
        nodes.append({"id": "write", "opcode": "initc7", "params": {"ichan": 1, "ictlno": 10, "ivalue": 1}})
    config = payload["sequencerConfig"]
    config["playback_end_step"] = 96 if mode == "short" else 256
    track = config["tracks"][0]
    track["pads"][0]["steps"] = [{"note": key, "velocity": 90} for key in (60, 64, 67, 64)]
    if mode == "interrupted":
        # Only the melody changes in measure 4. The controller continues uninterrupted.
        track.update(pad_loop_enabled=True, pad_loop_sequence=[0] * 12 + [1] * 4 + [0] * 16)
        track["pads"].append({"pad_index": 1, "length_beats": 1,
                              "steps": [{"note": key, "velocity": 90} for key in (72, 71, 69, 67)]})
    config["controller_tracks"][0].update(controller_number=10, controller_mode="step", reset_value=0,
        target_channels=[1], pads=[{"pad_index": 0, "length_beats": 1, "steps": [127, 0, 127, 0]}])
    with _client(tmp_path) as client:
        response = client.post("/api/bundles/export/performance-csd", json=payload)
        assert response.status_code == 200, response.text
    with zipfile.ZipFile(BytesIO(response.content)) as archive:
        csd = archive.read("Offline_Export/Offline_Export.csd").decode()
    score = csd.split("<CsScore>")[1]
    if mode not in ("score", "interrupted"):
        assert "gi_vcs_patterns" not in csd
        assert "; Pattern " not in score
        if mode != "midiFile":
            assert "i 9000 2 0.000021 10 127" in score
        return
    assert "event_i" in csd
    definitions = [line.split() for line in score.splitlines() if line.startswith("i 8965 ")]
    addresses = {fields[5]: fields[4] for fields in definitions}
    assert addresses.keys() == {"1", "9000"}
    assert score.count("; Pattern ") == len(definitions) == 2
    assert (f"; Pattern {addresses['9000']} | Channel 1, CC 10\n"
            ";   Measures 2-8 | 00:02-00:16\n"
            f"i 8965 0 0 {addresses['9000']} 9000 ") in score
    note_ranges = (";   Measures 2-3 | 00:02-00:06\n;   Measures 5-8 | 00:08-00:16"
                   if mode == "interrupted" else ";   Measures 2-8 | 00:02-00:16")
    assert (f"; Pattern {addresses['1']} | Instrument 1\n{note_ranges}\n"
            f"i 8965 0 0 {addresses['1']} 1 ") in score
    assert score.count("; Measure ") == 8
    assert score.count("i 8967 ") == 7
    assert score.count("i 8966 ") == (6 if mode == "interrupted" else 7)
    assert "i 9000 0 0.000021 10 0\ni 9000 0 0.000021 10 127" in score
    assert "i 9000 2 0.000021 10 127" not in score
    assert "f 0 18" in score


def test_csd_removes_only_unused_score_branches_and_preserves_drum_audio(tmp_path):
    from backend.tests.csound_test_support import load_patch_fixture
    from backend.tests.test_control_flow import sound, samples
    import numpy as np

    payload = _performance_csd_export_payload()
    payload["eventSource"] = "score"
    patch = load_patch_fixture("analog_drumkit_cymbals")
    exported = payload["performanceExport"]
    exported["patch_definitions"] = [{**patch.model_dump(mode="json"), "sourcePatchId": "kit"}]
    exported["performance"]["config"] = {
        "version": 22,
        "instruments": [{"id": "drums", "patchId": "kit", "midiChannel": 1,
                         "performanceControllerValues": {"hihat_tuning": 1, "snare_tuning": 1},
                         "performanceControllerMidiCCs": {"hihat_tuning": 21, "snare_tuning": 22}}],
        "audioGraph": {"routes": [dict(id=side, sourceId="drums", sourcePort=side,
                                       targetId="$output", targetPort=side) for side in ("left", "right")]},
    }
    sequencer = payload["sequencerConfig"]
    sequencer.update(playback_end_step=256, controller_tracks=[])
    track = sequencer["tracks"][0]
    track["gate_ratio"] = 0.02
    track["pads"][0]["steps"] = [{"note": key, "velocity": 96} for key in (35, 38, 35, 38)]

    with _client(tmp_path) as client:
        def export(**options):
            response = client.post("/api/bundles/export/performance-csd", json={**payload, **options})
            assert response.status_code == 200, response.text
            with zipfile.ZipFile(BytesIO(response.content)) as archive:
                return archive.read("Offline_Export/Offline_Export.csd").decode()

        full = export()
        assert export(removeUnusedBranches=False) == full
        trimmed = export(removeUnusedBranches=True)
        midi = export(eventSource="midiFile", removeUnusedBranches=True)
        assert midi == export(eventSource="midiFile")
        assert client.post("/api/bundles/export/performance-csd",
                           json={**payload, "removeUnusedBranches": "false"}).status_code == 422

    assert full.count("; case:") == midi.count("; case:") == 18
    assert "; Optimized for exported score" not in full + midi
    assert "; Optimized for exported score" in trimmed
    assert "Retained 2 of 17" in trimmed and trimmed.count("; case:") == 3
    assert "; MIDI notes: 35 (Bass drum), 38 (Snare)" in trimmed
    assert "; Other MIDI notes select Default Silence" in trimmed
    assert "hihat_tuning" not in trimmed and "snare_tuning" in trimmed
    assert len(trimmed) < len(full)
    assert "; Pattern " in trimmed
    assert full.split("<CsScore>")[1] == trimmed.split("<CsScore>")[1]

    def render(csd):
        orc = csd.split("<CsInstruments>")[1].split("</CsInstruments>")[0]
        score = csd.split("<CsScore>")[1].split("</CsScore>")[0]
        with sound(orc, score) as cs:
            return samples(cs, 24000)

    reference = render(full)
    assert np.max(np.abs(reference)) > 0.01
    np.testing.assert_array_equal(render(trimmed), reference)


def test_score_branch_assets_follow_all_instances_of_the_same_patch(tmp_path):
    from copy import deepcopy
    from backend.tests.test_control_flow import branch_patch

    payload = _performance_csd_export_payload()
    payload.update(eventSource="score", removeUnusedBranches=True)
    exported = payload["performanceExport"]
    graph = branch_patch(kind="if").graph.model_dump(mode="json")
    graph["nodes"].append({"id": "table", "opcode": "GEN"})
    graph["control_flow"]["branch"]["cases"][0]["node_ids"].append("table")
    asset = "drum.wav"
    graph["ui_layout"]["gen_nodes"] = {"table": {
        "mode": "ftgen", "tableNumber": 0, "tableSize": 1024, "routineNumber": 1,
        "sampleAsset": {"asset_id": "drum", "original_name": asset, "stored_name": asset,
                        "content_type": "audio/wav", "size_bytes": 4},
    }}
    exported["patch_definitions"][0].update(graph=graph, schema_version=2)
    exported["performance"]["config"]["instruments"] = [
        {"id": f"kit-{channel}", "patchId": "patch-1", "midiChannel": channel} for channel in (1, 2)]
    tracks = payload["sequencerConfig"]["tracks"]
    tracks.append({**deepcopy(tracks[0]), "track_id": "voice-2", "midi_channel": 2})
    tracks[1]["pads"][0]["steps"][0]["note"] = 36
    with _client(tmp_path) as client:
        def export():
            response = client.post("/api/bundles/export/performance-csd", json=payload)
            assert response.status_code == 200, response.text
            with zipfile.ZipFile(BytesIO(response.content)) as archive:
                return archive.read("Offline_Export/Offline_Export.csd").decode(), archive.namelist()

        (tmp_path / "gen_audio_assets" / asset).write_bytes(b"RIFF")
        csd, files = export()
        assert "Offline_Export/assets/drum.wav" in files
        assert csd.count("ftgen ") == 1
        assert csd.count("Retained False") == 1
        tracks[1]["pads"][0]["steps"][0]["note"] = 42
        csd, files = export()
        assert "Offline_Export/assets/drum.wav" not in files
        assert "drum.wav" not in csd and "ftgen " not in csd
        assert csd.count("Retained False") == 2


def test_csd_pattern_usage_ends_at_export_cutoff_before_release_tail(tmp_path):
    payload = _performance_csd_export_payload()
    payload["eventSource"] = "score"
    config = payload["sequencerConfig"]
    config.update(playback_start_step=64, playback_end_step=560, controller_tracks=[])
    # The second half of every bar is silent, so even the cropped last bar matches.
    track = config["tracks"][0]
    track["length_beats"] = 4
    track["pads"][0].update(length_beats=4, steps=[{"note": n, "velocity": 95} for n in range(60, 68)] + [None] * 8)
    with _client(tmp_path) as client:
        response = client.post("/api/bundles/export/performance-csd", json=payload)
        assert response.status_code == 200, response.text
    with zipfile.ZipFile(BytesIO(response.content)) as archive:
        csd = archive.read("Offline_Export/Offline_Export.csd").decode()
    assert ";   Measures 3-18 | 00:00-00:31\n" in csd
    assert "; Measure 18 | 00:30\n" in csd
    assert "f 0 33\n" in csd


def test_controller_step_score_export_preserves_double_speed_gate(tmp_path: Path) -> None:
    payload = _performance_csd_export_payload()
    payload["performanceExport"]["patch_definitions"][0]["graph"]["nodes"].append({
        "id": "reader", "opcode": "ctrl7", "params": {"ichan": 16, "ictlno": 24},
    })
    payload["eventSource"] = "score"
    config = json.loads((Path(__file__).parent / "fixtures/sequencers/trance_gate_steps.json").read_text())
    payload["sequencerConfig"].update(config)
    with _client(tmp_path) as client:
        response = client.post("/api/bundles/export/performance-csd", json=payload)
        assert response.status_code == 200, response.text
    with zipfile.ZipFile(BytesIO(response.content)) as archive:
        csd = archive.read("Offline_Export/Offline_Export.csd").decode()
    assert "p3 = max(p3, 1 / kr)" in csd
    assert "ksmps = 1" in csd
    # Observe actual setter initializations, including those queued by the player.
    from backend.tests.test_control_flow import sound

    orc = csd.split("<CsInstruments>")[1].split("</CsInstruments>")[0]
    score = csd.split("<CsScore>")[1].split("</CsScore>")[0]
    orc = orc.replace("instr 9000\n", """giWrites init 0
instr 9000
 chnset p2, sprintf("time%d", giWrites)
 chnset p4, sprintf("index%d", giWrites)
 chnset p5, sprintf("value%d", giWrites)
 giWrites += 1
 chnset giWrites, "count"
""")
    with sound(orc, score) as cs:
        while cs.performKsmps() == 0:
            pass
        count = int(cs.controlChannel("count")[0])
        writes = [[cs.controlChannel(f"{field}{n}")[0] for field in ("time", "index", "value")] for n in range(count)]
    track = config["controller_tracks"][0]
    steps = [value for pad in track["pad_loop_sequence"] for value in track["pads"][pad]["steps"]]
    expected = [(0, 0)] + [(step * 60 / 137 / 8, value) for step, value in enumerate(steps)
                          if step == 0 or steps[step - 1] != value]
    assert [index for _, index, _ in writes] == [1944] * len(expected)
    assert [value for _, _, value in writes] == [value for _, value in expected]
    assert [time for time, _, _ in writes] == pytest.approx([time for time, _ in expected], abs=1e-6)


def test_controller_step_score_retains_repeated_writes_with_note_initc7(tmp_path: Path) -> None:
    payload = _performance_csd_export_payload()
    payload["performanceExport"]["patch_definitions"][0]["graph"]["nodes"].append({
        "id": "reader", "opcode": "midictrl", "params": {"inum": 1},
    })
    payload["eventSource"] = "score"
    payload["performanceExport"]["patch_definitions"][0]["graph"]["nodes"].append({
        "id": "init", "opcode": "initc7", "params": {"ichan": 1, "ictlno": 1, "ivalue": 1},
    })
    track = payload["sequencerConfig"]["controller_tracks"][0]
    track.update(controller_mode="step", reset_value=12, target_channels=[1])
    track["pads"][0]["steps"] = [None, 0, 64, 64]
    with _client(tmp_path) as client:
        response = client.post("/api/bundles/export/performance-csd", json=payload)
        assert response.status_code == 200, response.text
    with zipfile.ZipFile(BytesIO(response.content)) as archive:
        csd = archive.read("Offline_Export/Offline_Export.csd").decode()
    assert [int(line.split()[5]) for line in csd.splitlines() if line.startswith("i 9000 ")] == [12, 0, 64, 64, 12]


def test_controller_step_score_compaction_preserves_overlapping_lanes_and_pad_changes(tmp_path: Path, monkeypatch) -> None:
    import copy

    payload = _performance_csd_export_payload()
    payload["performanceExport"]["patch_definitions"][0]["graph"]["nodes"].append({
        "id": "reader", "opcode": "ctrl7", "params": {"ichan": 4, "ictlno": 1},
    })
    payload["eventSource"] = "score"
    payload["midiControllers"] = [{"controllerNumber": 1, "value": 32, "targetChannels": [1, 4]}]
    config = payload["sequencerConfig"]
    config["playback_end_step"] = 16
    first = config["controller_tracks"][0]
    first.update(controller_mode="step", reset_value=12, target_channels=[1, 4],
                 pad_loop_enabled=True, pad_loop_repeat=False, pad_loop_sequence=[0, 1])
    first["pads"] = [dict(pad_index=0, length_beats=1, steps=[64, 64, None, 64]),
                     dict(pad_index=1, length_beats=1, steps=[64, None, 0, 0])]
    second = copy.deepcopy(first)
    second.update(track_id="competing", reset_value=90, target_channels=[4])
    second["pads"][0]["steps"] = [20, None, 20, None]
    second["pads"][1]["steps"] = [20, 20, None, None]
    config["controller_tracks"].append(second)
    untouched = copy.deepcopy(payload)

    def extract(response):
        assert response.status_code == 200, response.text
        with zipfile.ZipFile(BytesIO(response.content)) as archive:
            csd = archive.read("Offline_Export/Offline_Export.csd").decode()
        rows = [line.split() for line in csd.splitlines() if line.startswith("i 9000 ")]
        return csd, [(float(row[2]), int(row[4]), int(row[5])) for row in rows]

    with _client(tmp_path) as client:
        compact, actual = extract(client.post("/api/bundles/export/performance-csd", json=payload))
        collect = PerformanceExportService._score_controller_events
        monkeypatch.setattr(PerformanceExportService, "_score_controller_events", staticmethod(
            lambda events, **kw: collect(events, deduplicate=False),
        ))
        original, expected = extract(client.post("/api/bundles/export/performance-csd", json=payload))
    assert payload == untouched
    assert len(actual) < len(expected)
    before, after = {}, {}
    for time in sorted({time for time, _, _ in expected}):
        before.update((key, value) for t, key, value in expected if t == time)
        after.update((key, value) for t, key, value in actual if t == time)
        assert after == before
    assert [row for row in actual if row[0] == 0] == [row for row in expected if row[0] == 0]
    assert [line for line in compact.splitlines() if line.startswith(("i 1 ", "f 0 "))] == [
        line for line in original.splitlines() if line.startswith(("i 1 ", "f 0 "))
    ]


@pytest.mark.parametrize("source", ["score", "midiFile"])
def test_csd_export_prunes_only_unobserved_controller_values(tmp_path, monkeypatch, source):
    from backend.tests.csound_test_support import load_patch_fixture

    payload = _performance_csd_export_payload()
    payload["approximateControllerCurves"] = False
    payload["eventSource"] = source
    exported = payload["performanceExport"]
    graph = load_patch_fixture("performance_controller_midi").graph.model_dump(mode="json", by_alias=True)
    graph["nodes"].append(dict(id="latch", opcode="phasor"))
    graph["connections"].append(dict(from_node_id="setting", from_port_id="iout", to_node_id="latch", to_port_id="iphs"))
    graph["nodes"].append({"id": "cutoff", "opcode": "midictrl", "params": {"inum": 10}})
    exported["patch_definitions"][0]["graph"] = graph
    exported["performance"]["config"] = {"version": 22, "instruments": [{
        "id": "one", "patchId": "patch-1", "midiChannel": 1,
        "performanceControllerMidiCCs": {"setting": 21},
    }]}
    config = payload["sequencerConfig"]
    config["controller_tracks"][0].update(controller_number=21, target_channels=[1])
    config["tracks"][0]["pads"][0]["steps"][2] = {"note": 64, "velocity": 100}
    import copy
    cutoff = copy.deepcopy(config["controller_tracks"][0])
    cutoff.update(track_id="continuous-cutoff", controller_number=10)
    config["controller_tracks"].append(cutoff)

    def extract(response):
        assert response.status_code == 200, response.text
        with zipfile.ZipFile(BytesIO(response.content)) as archive:
            return {name: archive.read(name) for name in archive.namelist()}

    with _client(tmp_path) as client:
        compact = extract(client.post("/api/bundles/export/performance-csd", json=payload))
        monkeypatch.setattr(PerformanceExportService, "_score_controller_read_indices", staticmethod(lambda _: None))
        monkeypatch.setattr(PerformanceExportService, "_compact_mapped_controller_events", staticmethod(lambda events, _: events))
        original = extract(client.post("/api/bundles/export/performance-csd", json=payload))
    if source == "midiFile":
        assert compact == original  # No MIDI tick quantization or captured event changes.
        return
    name = "Offline_Export/Offline_Export.csd"
    before, after = original[name].decode().splitlines(), compact[name].decode().splitlines()
    assert len(after) < len(before)
    for prefix in ("i 2 ", "f 0 "):
        assert [row for row in after if row.startswith(prefix)] == [row for row in before if row.startswith(prefix)]
    assert [row for row in after if row.startswith("i 9000 ") and row.split()[4] == "10"] == [
        row for row in before if row.startswith("i 9000 ") and row.split()[4] == "10"]
    assert not any(row.startswith("i 9000 ") and row.split()[4] == "21" and float(row.split()[2]) > 0 for row in after)
    assert sum(row.startswith("i 1 ") for row in after) < sum(row.startswith("i 1 ") for row in before)


@pytest.mark.parametrize("source", ["score", "midiFile"])
def test_csd_export_reuses_controller_fields_and_limits_branch_reads(tmp_path, monkeypatch, source):
    from backend.tests.csound_test_support import load_patch_fixture
    from backend.tests.test_performance_export_compaction import expand_score_macros

    payload = _performance_csd_export_payload()
    payload["useOriginalControllerCurves"] = False
    payload["eventSource"] = source
    exported = payload["performanceExport"]
    graph = load_patch_fixture("branch_controller").graph.model_dump(mode="json", by_alias=True)
    graph["nodes"].append({"id": "cutoff", "opcode": "midictrl", "params": {"inum": 10}})
    # Exercise initialization-only compaction in the selected drum case.
    graph["nodes"].append(dict(id="latch", opcode="phasor"))
    graph["connections"].append(dict(from_node_id="amount", from_port_id="iout", to_node_id="latch", to_port_id="iphs"))
    graph["control_flow"]["branch"]["cases"][0]["node_ids"].append("latch")
    exported["patch_definitions"][0].update(graph=graph, schema_version=2)
    exported["performance"]["config"] = {"version": 22, "instruments": [{
        "id": "kit", "patchId": "patch-1", "midiChannel": 1,
        "performanceControllerMidiCCs": {"amount": 21},
    }]}
    config = payload["sequencerConfig"]
    config["playback_end_step"] = 128
    config["tracks"][0]["pads"][0]["steps"] = [
        {"note": pitch, "velocity": 100} for pitch in [36, 42, 42, 42]]
    track = config["controller_tracks"][0]
    track.update(controller_number=21, target_channels=[1])
    import copy
    cutoff = copy.deepcopy(track)
    cutoff.update(track_id="cutoff", controller_number=10)
    config["controller_tracks"].append(cutoff)

    def extract(response):
        assert response.status_code == 200, response.text
        with zipfile.ZipFile(BytesIO(response.content)) as archive:
            return {name: archive.read(name) for name in archive.namelist()}

    with _client(tmp_path) as client:
        packed = extract(client.post("/api/bundles/export/performance-csd", json=payload))
        monkeypatch.setattr("backend.app.services.performance_export_service.controller_note_filters", lambda _: {})
        monkeypatch.setattr("backend.app.services.performance_export_service.compact_score_macros", lambda lines: lines)
        original = extract(client.post("/api/bundles/export/performance-csd", json=payload))
    if source == "midiFile":
        assert packed == original
        return
    name = "Offline_Export/Offline_Export.csd"
    before, after = original[name].decode(), packed[name].decode()
    assert len(after) < len(before)
    assert "#define VCS" in after
    assert after.split("<CsScore>")[0] == before.split("<CsScore>")[0]  # Includes all instrument comments.
    rows = expand_score_macros(after.splitlines())
    expected = before.splitlines()
    assert [line for line in rows if not line.startswith("i 1 ")] == [
        line for line in expected if not line.startswith("i 1 ")]
    assert sum(line.startswith("i 1 ") for line in rows) < sum(line.startswith("i 1 ") for line in expected) / 2


@pytest.mark.parametrize("mode", ["curve", "step", "initc7", "midiFile"])
def test_csd_curve_approximation_default_exact_option_and_fallbacks(tmp_path, mode):
    from backend.app.services.performance_export_curves import is_curve_score_line

    payload = _performance_csd_export_payload()
    payload["useOriginalControllerCurves"] = False
    payload["eventSource"] = "midiFile" if mode == "midiFile" else "score"
    graph = payload["performanceExport"]["patch_definitions"][0]["graph"]
    graph["nodes"].append({"id": "reader", "opcode": "midictrl", "params": {"inum": 1}})
    if mode == "initc7":
        graph["nodes"].append({"id": "init", "opcode": "initc7", "params": {"ichan": 1, "ictlno": 1, "ivalue": .5}})
    track = payload["sequencerConfig"]["controller_tracks"][0]
    track["target_channels"] = [1]
    if mode == "step":
        track["controller_mode"] = "step"
        track["pads"][0]["steps"] = [0, 127, 0, 127]

    def extract(response):
        assert response.status_code == 200, response.text
        with zipfile.ZipFile(BytesIO(response.content)) as archive:
            return {name: archive.read(name) for name in archive.namelist()}

    with _client(tmp_path) as client:
        approximate = extract(client.post("/api/bundles/export/performance-csd", json=payload))
        payload["approximateControllerCurves"] = False
        exact = extract(client.post("/api/bundles/export/performance-csd", json=payload))
        payload["approximateControllerCurves"] = "yes"
        assert client.post("/api/bundles/export/performance-csd", json=payload).status_code == 422
    if mode != "curve":
        assert approximate == exact
        return
    before = exact["Offline_Export/Offline_Export.csd"].decode().splitlines()
    after = approximate["Offline_Export/Offline_Export.csd"].decode().splitlines()
    assert any(is_curve_score_line(line) for line in after)
    assert not any(is_curve_score_line(line) for line in before)
    assert "maximum error of 1 MIDI unit" in approximate["Offline_Export/WARNINGS.txt"].decode()
    assert len([line for line in after if line.startswith("i ")]) < len([line for line in before if line.startswith("i ")])
    assert [line for line in after if line.startswith(("i 1 ", "f 0 "))] == [
        line for line in before if line.startswith(("i 1 ", "f 0 "))]


@pytest.mark.parametrize("value", [0, 11, 1.5, "5", True, None])
def test_csd_curve_tolerance_rejects_invalid_values(tmp_path, value):
    payload = _performance_csd_export_payload()
    payload["controllerCurveTolerance"] = value
    with _client(tmp_path) as client:
        response = client.post("/api/bundles/export/performance-csd", json=payload)
    assert response.status_code == 422
    assert "controllerCurveTolerance" in response.text


def test_csd_curve_tolerance_reduces_file_size_and_records_selected_accuracy(tmp_path):
    payload = _performance_csd_export_payload()
    payload["useOriginalControllerCurves"] = False
    payload["eventSource"] = "score"
    payload["performanceExport"]["patch_definitions"][0]["graph"]["nodes"].append({
        "id": "reader", "opcode": "midictrl", "params": {"inum": 1},
    })
    payload["sequencerConfig"]["playback_end_step"] = 128
    track = payload["sequencerConfig"]["controller_tracks"][0]
    track.update(target_channels=[1], length_beats=16)
    track["pads"][0].update(length_beats=16, keypoints=[
        {"position": position, "value": value} for position, value in
        [(0, 20), (.25, 110), (.5, 30), (.75, 90), (1, 20)]
    ])
    results = []
    with _client(tmp_path) as client:
        for tolerance in (1, 5, 10):
            if tolerance != 1:  # Omitted setting must still default to 1.
                payload["controllerCurveTolerance"] = tolerance
            response = client.post("/api/bundles/export/performance-csd", json=payload)
            assert response.status_code == 200, response.text
            with zipfile.ZipFile(BytesIO(response.content)) as archive:
                csd = archive.read("Offline_Export/Offline_Export.csd").decode()
                warnings = archive.read("Offline_Export/WARNINGS.txt").decode()
            assert f"maximum error {tolerance}/127" in csd
            assert f"maximum error of {tolerance} MIDI" in warnings
            results.append(csd)
    assert len(results[2]) < len(results[1]) < len(results[0])
    def musical_lines(csd):
        return [line for line in csd.splitlines() if line.startswith(("i 1 ", "f 0 "))]
    assert musical_lines(results[0]) == musical_lines(results[1]) == musical_lines(results[2])


def test_csd_exports_one_original_curve_for_held_notes_and_raw_midi_by_default(tmp_path):
    from backend.tests.test_performance_export_splines import spline_payload

    payload = spline_payload()
    results = []
    with _client(tmp_path) as client:
        for tolerance in (1, 10):
            payload["controllerCurveTolerance"] = tolerance
            response = client.post("/api/bundles/export/performance-csd", json=payload)
            assert response.status_code == 200, response.text
            with zipfile.ZipFile(BytesIO(response.content)) as archive:
                csd = archive.read("Offline_Export/Offline_Export.csd").decode()
                assert "Offline_Export/WARNINGS.txt" not in archive.namelist()
            assert "iraw, idue VcsSplineEvent" in csd
            assert "i_vcs_cc VcsSplineI" not in csd
            assert " kvalue linseg " not in csd
            assert sum(line.startswith("i 1 ") for line in csd.splitlines()) == 2  # Startup CC and one shared curve.
            results.append(csd)
        assert results[0] == results[1]  # Exact authored curves do not use tolerance.
        payload["useOriginalControllerCurves"] = False
        response = client.post("/api/bundles/export/performance-csd", json=payload)
        assert response.status_code == 200
        with zipfile.ZipFile(BytesIO(response.content)) as archive:
            legacy = archive.read("Offline_Export/Offline_Export.csd").decode()
        assert "gi_vcs_spline_quantum" not in legacy
        assert " kvalue linseg " in legacy
        for invalid in ("yes", 1, None):
            payload["useOriginalControllerCurves"] = invalid
            response = client.post("/api/bundles/export/performance-csd", json=payload)
            assert response.status_code == 422
            assert "useOriginalControllerCurves" in response.text


def test_capture_and_ctrl7_opcode_api(tmp_path):
    with _client(tmp_path) as client:
        catalog = {o['name']: o for o in client.get('/api/opcodes').json()}
        reader = catalog['ctrl7']
        assert [p['signal_type'] for p in reader['inputs']] == ['i', 'i', 'k', 'k', 'i']
        assert not reader['inputs'][-1]['required']
        assert reader['documentation_url'] == 'https://csound.com/docs/manual/ctrl7.html'
        clouds = catalog['granular_clouds']
        assert clouds['documentation_url'].endswith('/granular_clouds.md')
        assert [p['signal_type'] for p in clouds['inputs']] == ['a', 'a', 'i'] + ['k'] * 26
        assert [p['id'] for p in clouds['outputs']] == ['aleftout', 'arightout']
        capture = catalog['stereo_capture']
        assert [p['id'] for p in capture['outputs']] == ['aleftout', 'arightout']
        assert [p['signal_type'] for p in capture['inputs']] == ['a', 'a'] + ['k'] * 4 + ['i'] * 7


def test_initc7_opcode_api(tmp_path):
    with _client(tmp_path) as client:
        catalog = {o["name"]: o for o in client.get("/api/opcodes").json()}
        initializer = catalog["initc7"]
        assert initializer["documentation_url"] == "https://csound.com/docs/manual/initc7.html"
        assert [(p["id"], p["signal_type"], p["default"]) for p in initializer["inputs"]] == [
            ("ichan", "i", 1), ("ictlno", "i", 20), ("ivalue", "i", 1),
        ]
        assert all(p["required"] for p in initializer["inputs"])
        assert initializer["outputs"] == []


@pytest.mark.parametrize('event_source', ['midiFile', 'score'])
def test_stereo_moog_filter_exports_time_zero_controls_and_full_scale_resets(tmp_path, event_source):
    from backend.app.models.export import ExportedPatchDefinition
    from backend.tests.csound_test_support import load_patch_fixture
    from backend.tools.stereo_delay_audio import insert_graph, probe_source

    patch = load_patch_fixture("stereo_moog_filter")
    payload = _performance_csd_export_payload()
    payload["eventSource"] = event_source
    payload["performanceExport"]["patch_definitions"] = [
        ExportedPatchDefinition(sourcePatchId=p.id, **p.model_dump(exclude={"id"})).model_dump(mode="json", by_alias=True)
        for p in (probe_source(), patch)]
    payload["performanceExport"]["performance"]["config"] = dict(version=20, instruments=[
        dict(id="source", patchId="stereo-delay-probe", midiChannel=0),
        dict(id="delay", patchId=patch.id, midiChannel=0, performanceControllerValues={"smf_channel": 3}),
    ], audioGraph=insert_graph().model_dump(mode="json", by_alias=True))
    payload["sequencerConfig"] = dict(timing={"tempo_bpm": 120}, playback_end_step=16, controller_tracks=[
        dict(track_id=f"moog-{cc}", controller_number=cc, controller_mode="step",
             reset_value=127, target_channels=[3], timing={"steps_per_beat": 4}, length_beats=2,
             pads=[dict(pad_index=0, steps=[value, None, 127, None, 0, None, 64])])
        for cc, value in [(20, 64), (21, 0)]
    ])
    with _client(tmp_path) as client:
        response = client.post("/api/bundles/export/performance-csd", json=payload)
        assert response.status_code == 200, response.text
    with zipfile.ZipFile(BytesIO(response.content)) as archive:
        if event_source == "midiFile":
            events = [(tick, message.control, message.value)
                      for tick, message in _midi_messages_with_absolute_ticks(archive.read("Offline_Export/Offline_Export.mid"))
                      if message.type == "control_change" and message.channel == 2]
        else:
            csd = archive.read("Offline_Export/Offline_Export.csd").decode()
            rows = [line.split() for line in csd.splitlines() if line.startswith("i 9000 ")]
            events = [(float(row[2]), int(row[4]) % 128, int(row[5]))
                      for row in rows if int(row[4]) // 128 == 2]
        for cc, initial in [(20, 64), (21, 0)]:
            values = [(time, value) for time, controller, value in events if controller == cc]
            assert [value for time, value in values if time == 0][-1] == initial
            assert values[-1][1] == 127
            assert {value for time, value in values if time > 0} == {0, 64, 127}


@pytest.mark.parametrize('event_source', ['midiFile', 'score'])
def test_capture_step_export_reads_unassigned_control_channel_and_resets(tmp_path, event_source):
    from backend.app.models.export import ExportedPatchDefinition
    from backend.tests.csound_test_support import load_patch_fixture
    from backend.tools.stereo_delay_audio import insert_graph, probe_source
    patch = load_patch_fixture('granular_capture')
    payload = _performance_csd_export_payload()
    payload['eventSource'] = event_source
    payload['performanceExport']['patch_definitions'] = [
        ExportedPatchDefinition(sourcePatchId=p.id, **p.model_dump(exclude={'id'})).model_dump(mode='json', by_alias=True)
        for p in (probe_source(), patch)]
    payload['performanceExport']['performance']['config'] = dict(version=20, instruments=[
        dict(id='source', patchId='stereo-delay-probe', midiChannel=0),
        dict(id='delay', patchId=patch.id, midiChannel=0)], audioGraph=insert_graph().model_dump(mode='json', by_alias=True))
    payload['sequencerConfig'] = json.loads((Path(__file__).parent / 'fixtures/sequencers/granular_capture_steps.json').read_text())
    with _client(tmp_path) as client:
        response = client.post('/api/bundles/export/performance-csd', json=payload)
        assert response.status_code == 200, response.text
    with zipfile.ZipFile(BytesIO(response.content)) as archive:
        csd = archive.read('Offline_Export/Offline_Export.csd').decode()
        assert '#include "assets/vcs_stereo_capture.udo"' in csd
        if event_source == 'midiFile':
            messages = [m for _, m in _midi_messages_with_absolute_ticks(archive.read('Offline_Export/Offline_Export.mid'))
                        if m.type == 'control_change']
            for cc in (20, 21, 22, 23):
                values = [m.value for m in messages if m.control == cc and m.channel == 15]
                assert values[0] == values[-1] == 0 and 127 in values
        else:
            lines = [line.split() for line in csd.splitlines() if line.startswith('i 9000 ')]
            for cc in (20, 21, 22, 23):
                values = [int(parts[5]) for parts in lines if int(parts[4]) == 15*128 + cc]
                assert values[0] == values[-1] == 0 and 127 in values


@pytest.mark.parametrize("endpoint", ["/api/sessions", "/api/sessions/validate-instruments"])
def test_explicit_feedback_error_includes_named_stereo_routing_path(tmp_path: Path, endpoint: str) -> None:
    with _client(tmp_path) as client:
        source = client.post("/api/patches", json=_audio_outlet_only_source_patch_payload(name="PWM Lead")).json()
        effect = client.post("/api/patches", json=_always_on_effect_with_outlets_patch_payload(name="Reverb")).json()
        routes = []
        for port in ["left", "right"]:
            routes.extend([
                {"id": f"input-{port}", "sourceId": "lead", "sourcePort": port, "targetId": "hall", "targetPort": port, "kind": "insert", "sourceStage": "raw"},
                {"id": f"return-{port}", "sourceId": "hall", "sourcePort": port, "targetId": "lead", "targetPort": port, "kind": "insert", "targetStage": "strip"},
                {"id": f"send-{port}", "sourceId": "lead", "sourcePort": port, "targetId": "hall", "targetPort": port, "kind": "send"},
            ])
        response = client.post(endpoint, json={
            "instruments": [{"id": "lead", "patch_id": source["id"], "midi_channel": 7}, {"id": "hall", "patch_id": effect["id"], "midi_channel": 0}],
            "audio_graph": {"insertOwners": {"hall": "lead"}, "routes": routes},
        })
        assert response.status_code == 422
        detail = response.json()["detail"]
        assert "Effect routing would create an audio feedback loop." in detail["diagnostics"]
        assert "PWM Lead" in detail["diagnostics"][1]
        assert "MIDI Ch. 7" in detail["diagnostics"][1]
        feedback, = detail["audioDiagnostics"]
        assert feedback["instanceIds"] == ["hall", "lead"]
        assert feedback["routeIds"] == ["return-left", "return-right", "send-left", "send-right"]
        send = next(step for step in feedback["routingPath"] if step["kind"] == "send")
        assert send["source"] == {"id": "lead", "name": "PWM Lead", "midiChannel": 7, "stage": "strip", "ports": ["left", "right"]}
        assert send["target"]["insertOwnerId"] == "lead"
        assert send["target"]["name"] == "Reverb"
        assert send["routeIds"] == ["send-left", "send-right"]
        assert client.get("/api/sessions").json() == []


def test_input_value_precedence_reset_and_native_roundtrip(tmp_path: Path) -> None:
    """The input editor's two storage forms use the existing compiler and bundle contract."""
    payload = _minimal_patch_payload(name="Input values")
    graph = payload["graph"]
    graph["nodes"] = [
        {"id": "signal", "opcode": "const_a", "params": {"value": 0.1}},
        {"id": "out", "opcode": "outs", "params": {"left": -1e-7, "right": False}},
    ]
    params = graph["nodes"][1]["params"]
    with _client(tmp_path) as client:
        created = client.post("/api/patches", json=payload)
        assert created.status_code == 201
        patch_id = created.json()["id"]
        session = client.post("/api/sessions", json={"patch_id": patch_id}).json()["session_id"]

        def compile_current():
            saved = client.put(f"/api/patches/{patch_id}", json=payload)
            assert saved.status_code == 200
            return client.post(f"/api/sessions/{session}/compile")

        result = compile_current()
        assert result.status_code == 200
        line = next(line.strip() for line in result.json()["orc"].splitlines() if line.strip().startswith("outs "))
        assert [float(value) for value in line.removeprefix("outs ").split(",")] == [-1e-7, 0]
        graph["connections"] = [{"from_node_id": "signal", "from_port_id": "aout", "to_node_id": "out", "to_port_id": "left"}]
        assert "outs a_signal_aout_1, 0" in compile_current().json()["orc"]
        graph["ui_layout"] = {"input_formulas": {"out::left": {"expression": "0.75", "inputs": []}}}
        assert "outs 0.75, 0" in compile_current().json()["orc"]

        saved = client.get(f"/api/patches/{patch_id}").json()
        exported = client.post("/api/bundles/export/patch", json={**saved, "sourcePatchId": patch_id})
        assert exported.status_code == 200
        imported = client.post("/api/bundles/import/expand", content=exported.content,
                               headers={"X-File-Name": "values.orch.instrument.json", "Content-Type": "application/json"})
        assert imported.status_code == 200
        assert imported.json()["graph"] == saved["graph"]

        # Reset removes both stored layers but leaves the incoming cable intact.
        del params["left"]
        graph["ui_layout"] = {}
        assert "outs a_signal_aout_1, 0" in compile_current().json()["orc"]
        graph["connections"] = []
        result = compile_current()
        assert result.status_code == 422
        assert "Missing required input 'left'" in result.text


@pytest.mark.parametrize("event_source", ["midiFile", "score"])
def test_performance_exports_preserve_independent_curve_endpoints(tmp_path: Path, event_source: str) -> None:
    payload = _performance_csd_export_payload()
    payload["approximateControllerCurves"] = False
    payload["performanceExport"]["patch_definitions"][0]["graph"]["nodes"].append({
        "id": "reader", "opcode": "midictrl", "params": {"inum": 1},
    })
    payload["eventSource"] = event_source
    payload["sequencerConfig"]["playback_end_step"] = 16
    track = payload["sequencerConfig"]["controller_tracks"][0]
    track.update(controller_mode="curve", target_channels=[1], pad_loop_enabled=True,
                 pad_loop_repeat=False, pad_loop_sequence=[0, 1])
    track["pads"] = [{"pad_index": i, "length_beats": 1, "keypoints": [
        {"position": 0, "value": start}, {"position": 1, "value": end}]
    } for i, (start, end) in enumerate([(20, 50), (50, 90)])]
    with _client(tmp_path) as client:
        response = client.post("/api/bundles/export/performance-csd", json=payload)
    assert response.status_code == 200, response.text
    with zipfile.ZipFile(BytesIO(response.content)) as archive:
        if event_source == "score":
            csd = archive.read("Offline_Export/Offline_Export.csd").decode()
            values = [int(line.split()[5]) for line in csd.splitlines()
                      if line.startswith("i 9000 ") and line.split()[4] == "1"]
        else:
            values = [m.value for _, m in _midi_messages_with_absolute_ticks(
                archive.read("Offline_Export/Offline_Export.mid"))
                if m.type == "control_change" and m.channel == 0 and m.control == 1]
    assert values[0] == 20 and values[-1] == 90 and 50 in values
    assert values == sorted(values)
    assert max(b - a for a, b in zip(values, values[1:])) == 1
    assert len(values) <= 72


def test_adsyn_opcode_upload_save_compile_and_native_bundle(tmp_path):
    from backend.tests.adsyn_test_support import ANALYSIS_FILE, adsyn_patch
    from backend.app.services.gen_asset_references import collect_persisted_gen_audio_stored_names
    with _client(tmp_path) as client:
        opcode = client.get("/api/opcodes/adsyn").json()
        assert opcode["documentation_url"] == "https://csound.com/docs/manual/adsyn.html"
        assert [(p["id"], p["signal_type"], p["default"]) for p in opcode["inputs"]] == [
            ("kamod", "k", 1), ("kfmod", "k", 1), ("ksmod", "k", 1)]
        assert [(p["id"], p["signal_type"]) for p in opcode["outputs"]] == [("ares", "a")]
        upload = client.post("/api/assets/gen-audio", content=ANALYSIS_FILE.read_bytes(),
                             headers={"X-File-Name": "tone.het", "Content-Type": "application/octet-stream"})
        assert upload.status_code == 201
        asset = upload.json()
        patch = adsyn_patch(asset)
        created = client.post("/api/patches", json=patch.model_dump(mode="json"))
        assert created.status_code == 201, created.text
        loaded = client.get(f"/api/patches/{created.json()['id']}").json()
        assert loaded["graph"]["ui_layout"] == patch.graph.ui_layout
        session = client.post("/api/sessions", json={"patch_id": created.json()["id"]}).json()
        compiled = client.post(f"/api/sessions/{session['session_id']}/compile")
        assert compiled.status_code == 200, compiled.text
        assert f'adsyn 1, 1, 1, "{asset["stored_name"]}"' in compiled.json()["orc"]
        assert collect_persisted_gen_audio_stored_names(client.app.state.container.database) == {asset["stored_name"]}
        payload = {"sourcePatchId": created.json()["id"], **patch.model_dump(mode="json", exclude={"id"})}
        exported = client.post("/api/bundles/export/patch", json=payload)
        assert exported.status_code == 200, exported.text
        with zipfile.ZipFile(BytesIO(exported.content)) as archive:
            assert archive.read(f'audio/{asset["stored_name"]}') == ANALYSIS_FILE.read_bytes()
        # Simulate moving the bundle to a machine with no existing analysis file.
        (tmp_path / "gen_audio_assets" / asset["stored_name"]).unlink()
        imported = client.post("/api/bundles/import/expand", content=exported.content,
                               headers={"X-File-Name": "test.orch.instrument.zip", "Content-Type": "application/zip"})
        assert imported.status_code == 200, imported.text
        assert imported.json()["graph"]["ui_layout"] == patch.graph.ui_layout
        assert (tmp_path / "gen_audio_assets" / asset["stored_name"]).read_bytes() == ANALYSIS_FILE.read_bytes()


@pytest.mark.parametrize("mode", ["score", "midiFile"])
@pytest.mark.parametrize("subfolder", [True, False])
def test_adsyn_performance_exports_bundle_analysis(tmp_path, mode, subfolder):
    from backend.tests.adsyn_test_support import ANALYSIS_FILE, adsyn_patch
    from backend.app.engine.ctcsound_loader import load_ctcsound_module
    import numpy as np
    asset_dir = tmp_path / "gen_audio_assets"
    asset_dir.mkdir()
    (asset_dir / ANALYSIS_FILE.name).write_bytes(ANALYSIS_FILE.read_bytes())
    payload = _performance_csd_export_payload()
    patch = adsyn_patch(kamod=.2)
    payload["performanceExport"]["patch_definitions"][0]["graph"] = patch.graph.model_dump(mode="json", by_alias=True)
    payload["eventSource"] = mode
    payload["samplesInSubfolder"] = subfolder
    with _client(tmp_path) as client:
        native = client.post("/api/bundles/export/performance", json=payload["performanceExport"])
        assert native.status_code == 200, native.text
        with zipfile.ZipFile(BytesIO(native.content)) as archive:
            assert archive.read(f"audio/{ANALYSIS_FILE.name}") == ANALYSIS_FILE.read_bytes()
        response = client.post("/api/bundles/export/performance-csd", json=payload)
        assert response.status_code == 200, response.text
    destination = tmp_path / "offline"
    with zipfile.ZipFile(BytesIO(response.content)) as archive:
        assert sum(name.endswith(ANALYSIS_FILE.name) for name in archive.namelist()) == 1
        archive.extractall(destination)
    (asset_dir / ANALYSIS_FILE.name).unlink()
    root = destination / "Offline_Export"
    csd = (root / "Offline_Export.csd").read_text()
    relative_path = f"assets/{ANALYSIS_FILE.name}" if subfolder else ANALYSIS_FILE.name
    assert f'"{relative_path}"' in csd and str(asset_dir) not in csd
    # Render the exported bundle with its own directory as Csound's working directory.
    old_cwd = Path.cwd()
    cs = load_ctcsound_module().Csound()
    try:
        os.chdir(root)
        assert cs.compileCsdText(csd) == 0
        assert cs.start() == 0
        peak = 0.
        while cs.performKsmps() == 0:
            samples = cs.spout().copy()
            assert np.isfinite(samples).all()
            peak = max(peak, float(np.max(np.abs(samples))))
        assert peak > .01
    finally:
        cs.cleanup()
        cs.reset()
        os.chdir(old_cwd)


@pytest.mark.parametrize("contents", [b"not an analysis file", b"HETRO 1\n-1,0,32767,1"])
def test_adsyn_invalid_analysis_compile_and_export_diagnostics(tmp_path, contents):
    from backend.tests.adsyn_test_support import ANALYSIS_FILE, adsyn_patch
    with _client(tmp_path) as client:
        upload = client.post("/api/assets/gen-audio", content=contents, headers={"X-File-Name": ANALYSIS_FILE.name})
        patch = adsyn_patch(upload.json())
        saved = client.post("/api/patches", json=patch.model_dump(mode="json"))
        assert saved.status_code == 201
        session = client.post("/api/sessions", json={"patch_id": saved.json()["id"]}).json()
        result = client.post(f"/api/sessions/{session['session_id']}/compile")
        assert result.status_code == 422, result.text
        assert "adsyn node" in result.text
        payload = _performance_csd_export_payload()
        payload["performanceExport"]["patch_definitions"][0]["graph"] = patch.graph.model_dump(mode="json", by_alias=True)
        result = client.post("/api/bundles/export/performance-csd", json=payload)
        assert result.status_code == 400, result.text
        assert "hetro" in result.text.lower() or "track" in result.text.lower()


def test_goa_lead_session_compiles_limit_init_formula_as_audio(tmp_path: Path) -> None:
    from backend.tests.csound_test_support import load_patch_fixture

    with _client(tmp_path) as client:
        patch = client.post("/api/patches", json=load_patch_fixture("goa_trance_fm_lead").model_dump(mode="json"))
        assert patch.status_code == 201, patch.text
        session = client.post("/api/sessions", json={
            "instruments": [{"id": "lead", "patch_id": patch.json()["id"], "midi_channel": 5}],
            "audio_graph": {"masterId": "$master", "routes": [
                {"id": side, "sourceId": "lead", "sourcePort": side, "targetId": "$master", "targetPort": side}
                for side in ["left", "right"]
            ]},
        })
        assert session.status_code == 201, session.text
        compiled = client.post(f"/api/sessions/{session.json()['session_id']}/compile")
        assert compiled.status_code == 200, compiled.text
        limit = next(line for line in orc_code_lines(compiled.json()["orc"]) if " limit " in line)
        assert " limit a((i_pitch_kfreq_" in limit
        assert " * k_97626757_" in limit


def test_guarded_goa_lead_native_roundtrip_preserves_formulas_and_controller_overrides(tmp_path: Path) -> None:
    from backend.app.models.export import ExportedPatchDefinition
    from backend.tests.csound_test_support import load_patch_fixture
    from backend.tools.goa_lead_audio import SAVED_VALUES

    patch = load_patch_fixture("goa_trance_fm_lead_guarded")
    definition = ExportedPatchDefinition(sourcePatchId=patch.id, **patch.model_dump(exclude={"id"}))
    payload = definition.model_dump(mode="json", by_alias=True)
    with _client(tmp_path) as client:
        exported = client.post("/api/bundles/export/patch", json=payload)
        assert exported.status_code == 200, exported.text
        filename = "Goa_Trance_FM_Lead.orch.instrument.json"
        plan = {"patches": [{"id": "guarded-goa", "sourcePatchId": patch.id,
                             "type": "create", "name": patch.name}]}
        imported = client.post("/api/bundles/import/commit", files={"bundle": (filename, exported.content)},
                               data={"plan": json.dumps(plan)})
        assert imported.status_code == 200, imported.text
        restored = client.get("/api/patches/guarded-goa").json()
        assert restored["graph"] == payload["graph"]
        assert restored["instrument_type"] == "melody"
        session = client.post("/api/sessions", json={"instruments": [{
            "id": "lead", "patch_id": "guarded-goa", "midi_channel": 5,
            "performance_controller_values": SAVED_VALUES,
        }]})
        assert session.status_code == 201, session.text
        compiled = client.post(f'/api/sessions/{session.json()["session_id"]}/compile')
        assert compiled.status_code == 200, compiled.text
        bindings = compiled.json()["manifest"]["performanceControllers"]["lead"]
        assert {key: value["value"] for key, value in bindings.items()} == SAVED_VALUES
        orc = compiled.json()["orc"]
        assert sum(" statevar " in line for line in orc_code_lines(orc)) == 2
        assert "zdf_2pole" not in orc
        assert "goa_stability_coefficient_0" in orc and "goa_stability_coefficient_1" in orc


def test_altamax_opcode_catalog_contract(tmp_path):
    with _client(tmp_path) as client:
        response = client.get('/api/opcodes')
        assert response.status_code == 200
        catalog = {item['name']: item for item in response.json()}
        for name, output, manual in [('phasor', 'aphase', 'phasor'), ('mirror', 'aout', 'mirror'),
                                     ('linseg_a', 'aenv', 'linseg')]:
            spec = catalog[name]
            assert [(p['id'], p['signal_type']) for p in spec['outputs']] == [(output, 'a')]
            assert spec['documentation_url'] == f'https://csound.com/docs/manual/{manual}.html'
        assert catalog['phasor']['inputs'][0]['accepted_signal_types'] == ['a', 'k', 'i']
        assert catalog['linseg']['outputs'][0]['signal_type'] == 'k'


@pytest.mark.parametrize('fixture', ['enough', 'logan'])
@pytest.mark.parametrize('event_source', ['midiFile', 'score'])
def test_altamax_native_persistence_and_csd_exports(tmp_path, fixture, event_source):
    from backend.app.models.export import ExportedPatchDefinition
    from backend.tests.csound_test_support import load_patch_fixture

    patch = load_patch_fixture(fixture)
    bundle = ExportedPatchDefinition(sourcePatchId=patch.id, **patch.model_dump(exclude={'id'})).model_dump(mode='json', by_alias=True)
    values = {fixture + '_timbre': .7, fixture + '_evolution': 2, fixture + '_release': 1, fixture + '_level': .15}
    config = dict(version=20, instruments=[dict(id='voice', patchId=patch.id, midiChannel=1, performanceControllerValues=values)],
                  audioGraph=dict(masterId='$master', routes=[
                      dict(id=side, sourceId='voice', sourcePort=side, targetId='$master', targetPort=side)
                      for side in ('left', 'right')]))
    payload = _performance_csd_export_payload()
    payload['eventSource'] = event_source
    performance = payload['performanceExport']
    performance['patch_definitions'] = [bundle]
    performance['performance']['config'] = config
    with _client(tmp_path) as client:
        exported = client.post('/api/bundles/export/patch', json=bundle)
        assert exported.status_code == 200, exported.text
        plan = {'patches': [dict(id=patch.id, sourcePatchId=patch.id, type='create', name=patch.name)]}
        imported = client.post('/api/bundles/import/commit', files={'bundle': (fixture + '.orch.instrument.json', exported.content)},
                               data={'plan': json.dumps(plan)})
        assert imported.status_code == 200, imported.text
        restored = client.get('/api/patches/' + patch.id).json()
        assert restored['graph'] == bundle['graph'] and restored['instrument_type'] == 'melody'
        saved = client.post('/api/performances', json=dict(name='Altamax controls', config=config))
        assert saved.status_code == 201, saved.text
        assert client.get('/api/performances/' + saved.json()['id']).json()['config'] == config
        session = client.post('/api/sessions', json={'instruments': [
            dict(id='voice', patch_id=patch.id, midi_channel=1, performance_controller_values=values)]})
        assert session.status_code == 201, session.text
        compiled = client.post(f"/api/sessions/{session.json()['session_id']}/compile")
        assert compiled.status_code == 200, compiled.text
        bindings = compiled.json()['manifest']['performanceControllers']['voice']
        assert {key: item['value'] for key, item in bindings.items()} == values
        native = client.post('/api/bundles/export/performance', json=performance)
        expanded = client.post('/api/bundles/import/expand?preview=true', content=native.content,
                               headers={'X-File-Name': 'altamax.orch.performance.json'})
        assert expanded.status_code == 200, expanded.text
        assert expanded.json()['performance']['config'] == config
        exported = client.post('/api/bundles/export/performance-csd', json=payload)
        assert exported.status_code == 200, exported.text
        with zipfile.ZipFile(BytesIO(exported.content)) as archive:
            csd = archive.read('Offline_Export/Offline_Export.csd').decode()
        assert 'ksmps = 1' in csd
        assert (' ampmidi ' in csd) == (event_source == 'midiFile')
        assert (' oscil3 ' if fixture == 'enough' else ' phasor ') in csd
        for value in values.values():
            assert f'chnset {value:.17g},' in csd


def test_swept_gate_catalog_contract(tmp_path):
    with _client(tmp_path) as client:
        response = client.get('/api/opcodes')
        assert response.status_code == 200
        opcode = next(item for item in response.json() if item['name'] == 'swept_gate')
        assert [(p['id'], p['signal_type'], p['default']) for p in opcode['inputs']] == [
            ('kcommand', 'k', 0), ('istart', 'i', 2), ('iend', 'i', 16),
            ('itime', 'i', 4), ('ithreshold', 'i', .5), ('kmanual', 'k', 0)]
        assert [(p['id'], p['signal_type']) for p in opcode['outputs']] == [('agate', 'a'), ('apan', 'a')]
        assert opcode['documentation_url'].endswith('/documentation/instrument_design/trance_gate.md')


@pytest.mark.parametrize('event_source', ['midiFile', 'score'])
def test_trance_gate_export_preserves_lfo_commands_and_stop_reset(tmp_path, event_source):
    from backend.app.models.export import ExportedPatchDefinition
    from backend.tests.csound_test_support import load_patch_fixture
    from backend.tools.stereo_delay_audio import insert_graph, probe_source

    patch = load_patch_fixture('trance_gate')
    payload = _performance_csd_export_payload()
    payload['eventSource'] = event_source
    payload['performanceExport']['patch_definitions'] = [
        ExportedPatchDefinition(sourcePatchId=p.id, **p.model_dump(exclude={'id'})).model_dump(mode='json', by_alias=True)
        for p in (probe_source(), patch)]
    payload['performanceExport']['performance']['config'] = dict(version=20, instruments=[
        dict(id='source', patchId='stereo-delay-probe', midiChannel=0),
        dict(id='delay', patchId=patch.id, midiChannel=0)],
        audioGraph=insert_graph().model_dump(mode='json', by_alias=True))
    payload['sequencerConfig'] = dict(timing={'tempo_bpm': 120}, playback_end_step=16, controller_tracks=[
        dict(track_id='lfo', controller_number=29, controller_mode='step', reset_value=0,
             target_channels=[16], timing={'steps_per_beat': 4}, length_beats=4,
             pads=[dict(pad_index=0, steps=[127, 127, 64, 0, 127])])])
    with _client(tmp_path) as client:
        response = client.post('/api/bundles/export/performance-csd', json=payload)
        assert response.status_code == 200, response.text
    with zipfile.ZipFile(BytesIO(response.content)) as archive:
        csd = archive.read('Offline_Export/Offline_Export.csd').decode()
        assert csd.count('#include "assets/vcs_swept_gate.udo"') == 1
        if event_source == 'midiFile':
            events = [(tick, message.value) for tick, message in
                      _midi_messages_with_absolute_ticks(archive.read('Offline_Export/Offline_Export.mid'))
                      if message.type == 'control_change' and message.channel == 15 and message.control == 29]
            assert [value for _, value in events] == [0, 127, 127, 64, 0, 127, 0]
        else:
            rows = [line.split() for line in csd.splitlines() if line.startswith('i 9000 ')]
            events = [(float(row[2]), int(row[5])) for row in rows if int(row[4]) == 1949]
            # Repeated switch values may be compacted; they must never retrigger.
            assert [value for _, value in events] == [0, 127, 64, 0, 127, 0]
        assert [value for time, value in events if time == 0][-1] == 127
        assert events[-1][0] > 0 and events[-1][1] == 0


def test_browser_playback_external_activity_and_cleanup(tmp_path: Path) -> None:
    with _client(tmp_path, host_midi_token="test-token") as client:
        session_id = _create_running_session(client, patch_name="Playback policy")
        with client.websocket_connect(f"/ws/sessions/{session_id}/browser-clock") as browser:
            claim = {"type": "claim_controller", "audio_context_sample_rate": 48000,
                "queue_low_water_frames": 48000, "queue_high_water_frames": 86400, "max_blocks_per_request": 512}
            browser.send_json(claim)
            assert browser.receive_json()["live_input_held"] is False
            with client.websocket_connect("/ws/host-midi", headers={"authorization": "Bearer test-token"}) as host:
                host.send_json({"type": "register_host", "host_id": "host-a", "host_name": "Test", "protocol_version": 1})
                assert host.receive_json()["type"] == "host_registered"
                inventory = {"type": "device_inventory", "devices": [{"id": "host:keyboard:a", "name": "Keys",
                    "backend": "host_bridge", "selector": "keys", "host_id": "host-a", "timestamp_quality": "authoritative"}]}
                host.send_json(inventory)
                assert host.receive_json()["type"] == "device_inventory_ack"
                assert client.put(f"/api/sessions/{session_id}/midi-input", json={"midi_input": "host:keyboard:a"}).status_code == 200
                assert browser.receive_json() == {"type": "live_input_activity", "activity": False, "held": False, "reset": False}

                def send(messages):
                    host.send_json({"type": "midi_events", "events": [
                        {"device_id": "host:keyboard:a", "midi": message} for message in messages]})
                    return browser.receive_json()

                assert send([[0x90, 60, 100]]) == {"type": "live_input_activity", "activity": True, "held": True, "reset": False}
                browser.send_json(claim)
                assert browser.receive_json()["live_input_held"] is True
                # One summary for the batch, retaining the pedal after note release.
                assert send([[0xB0, 64, 127], [0x80, 60, 0]])["held"] is True
                assert send([[0xB0, 64, 0]])["held"] is False
                assert send([[0xB0, 74, 32]])["activity"] is True
                assert send([[0x90, 62, 100]])["held"] is True
                assert client.post(f"/api/sessions/{session_id}/panic").status_code == 200
                assert browser.receive_json() == {"type": "live_input_activity", "activity": False, "held": False, "reset": True}
                assert send([[0x90, 64, 100]])["held"] is True
                host.send_json({"type": "device_inventory", "devices": []})
                assert host.receive_json()["type"] == "device_inventory_ack"
                assert browser.receive_json()["held"] is False
                host.send_json(inventory)
                host.receive_json()
                assert send([[0x90, 65, 100]])["held"] is True
            # Unplugging must not strand Auto in Live with a held note.
            assert browser.receive_json() == {"type": "live_input_activity", "activity": False, "held": False, "reset": False}
            # Manual and automated messages are not echoed as external activity.
            browser.send_json({"type": "manual_midi", "midi": {"type": "note_on", "channel": 1, "note": 60}})
            browser.send_json({"type": "request_render", "block_count": 1})
            assert browser.receive_json()["type"] == "render_chunk"
            assert browser.receive_bytes()


def test_browser_playback_preferences_round_trip_in_app_state(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        state = {"version": 3, "browserClockLatencySettings": {"playbackMode": "auto", "inactivityTimeoutSeconds": 23}}
        assert client.put("/api/app-state", json={"state": state}).status_code == 200
        assert client.get("/api/app-state").json()["state"]["browserClockLatencySettings"] == state["browserClockLatencySettings"]


def _score_fixture():
    return json.loads((Path(__file__).parent / "fixtures/sequencers/score.json").read_text())


@pytest.mark.parametrize("archive_format", ["json", "zip"])
def test_score_sequencer_v21_save_appstate_v4_and_native_round_trip(tmp_path: Path, archive_format: str):
    payload = _performance_csd_export_payload()["performanceExport"]
    config = payload["performance"]["config"]
    config.update(version=21, sequencer={"scoreTracks": [_score_fixture()["authored"]]})
    with _client(tmp_path) as client:
        saved = client.post("/api/performances", json={"name": "Score", "config": config})
        assert saved.status_code == 201, saved.text
        assert client.get(f'/api/performances/{saved.json()["id"]}').json()["config"]["sequencer"] == config["sequencer"]
        state = {"version": 4, "sequencer": config["sequencer"]}
        assert client.put("/api/app-state", json={"state": state}).status_code == 200
        assert client.get("/api/app-state").json()["state"]["sequencer"] == config["sequencer"]
        exported = client.post("/api/bundles/export/performance", json=payload)
        assert exported.status_code == 200, exported.text
        data = exported.content
        if archive_format == "zip":
            buffer = BytesIO()
            with zipfile.ZipFile(buffer, "w") as archive:
                archive.writestr("score.orch.json", data)
            data = buffer.getvalue()
        imported = client.post("/api/bundles/import/expand", content=data,
            headers={"Content-Type": "application/octet-stream", "X-File-Name": f"score.orch.{archive_format}"})
        assert imported.status_code == 200, imported.text
        assert imported.json()["performance"]["config"]["sequencer"] == config["sequencer"]


@pytest.mark.parametrize("field,value", [("pitch", 128), ("start_ticks", -1), ("duration_ticks", 0), ("velocity", 1.5)])
def test_score_api_rejects_invalid_notes(tmp_path: Path, field, value):
    track = _score_fixture()["runtime"]
    track["pads"][0]["notes"][0][field] = value
    with _client(tmp_path) as client:
        response = client.put("/api/sessions/unknown/sequencer/config", json={"score_tracks": [track]})
        assert response.status_code == 422
        assert field in response.text


def test_score_persisted_limits_reject_atomically(tmp_path: Path):
    config = {"version": 21, "sequencer": {"scoreTracks": [_score_fixture()["authored"]]}}
    with _client(tmp_path) as client:
        saved = client.post("/api/performances", json={"name": "Score", "config": config}).json()
        original = json.loads(json.dumps(config))
        config["sequencer"]["scoreTracks"][0]["pads"][0]["lengthBeats"] = 8193
        assert client.put(f'/api/performances/{saved["id"]}', json={"config": config}).status_code == 422
        assert client.get(f'/api/performances/{saved["id"]}').json()["config"] == original


@pytest.mark.parametrize("event_source", ["midiFile", "score"])
def test_score_exports_chase_sustains_and_preserve_independent_durations(tmp_path: Path, event_source: str):
    payload = _performance_csd_export_payload()
    payload["eventSource"] = event_source
    payload["performanceExport"]["performance"]["config"]["version"] = 21
    # Export starts halfway into the first note. It ends at the same-pitch retrigger.
    payload["sequencerConfig"].update(tracks=[], score_tracks=[_score_fixture()["runtime"]], playback_start_step=4, playback_end_step=16)
    with _client(tmp_path) as client:
        response = client.post("/api/bundles/export/performance-csd", json=payload)
        assert response.status_code == 200, response.text
        with zipfile.ZipFile(BytesIO(response.content)) as archive:
            if event_source == "midiFile":
                events = [(tick, msg.type, msg.note, msg.velocity) for tick, msg in _midi_messages_with_absolute_ticks(
                    archive.read("Offline_Export/Offline_Export.mid")) if msg.type in {"note_on", "note_off"}]
                assert [e for e in events if e[1] == "note_on"] == [(0, "note_on", 60, 96), (0, "note_on", 64, 80), (240, "note_on", 60, 110)]
                assert (240, "note_off", 60, 0) in events
                assert (240, "note_off", 64, 0) in events
                assert (360, "note_off", 60, 0) in events
            else:
                csd = archive.read("Offline_Export/Offline_Export.csd").decode()
                events = [list(map(float, line.split()[2:])) for line in csd.splitlines() if line.startswith("i 1 ")]
                assert sorted(events) == sorted([[0, .25, 60, 96], [0, .25, 64, 80], [.25, .125, 60, 110]])


def test_performance_controller_types_api_and_running_definition_changes(tmp_path):
    payload = _audio_source_patch_payload()
    payload["graph"]["nodes"].extend([
        {"id": "count", "opcode": "perf_controller", "params": {"controller_type": "integer", "min": -3, "max": 3}},
        {"id": "enabled", "opcode": "perf_controller", "params": {"controller_type": "bool"}},
        {"id": "legacy", "opcode": "perf_controller", "params": {}},
    ])
    with _client(tmp_path) as client:
        saved_response = client.post("/api/patches", json=payload)
        assert saved_response.status_code == 201, saved_response.text
        saved = saved_response.json()
        listed = next(p for p in client.get("/api/patches").json() if p["id"] == saved["id"])
        assert [(d["controller_type"], d["default"]) for d in listed["performance_controllers"]] == [
            ("integer", 0), ("bool", 0), ("float", 0.5)]
        response = client.post("/api/sessions", json={"instruments": [
            {"id": "one", "patch_id": saved["id"], "midi_channel": 1,
             "performance_controller_values": {"count": -2, "enabled": 1}},
            {"id": "two", "patch_id": saved["id"], "midi_channel": 2,
             "performance_controller_values": {"count": 2, "enabled": 0}},
        ]})
        assert response.status_code == 201, response.text
        session = response.json()["session_id"]
        endpoint = f"/api/sessions/{session}/instruments/one/performance-controllers"
        started = client.post(f"/api/sessions/{session}/start")
        assert started.status_code == 200, started.text
        for values in ({"count": 0.5}, {"count": 2**53}, {"enabled": 0.5}, {"enabled": True}, {"enabled": 2}):
            assert client.put(endpoint, json={"values": values}).status_code == 422
        values = {"count": -1, "enabled": 0}
        assert client.put(endpoint, json={"values": values}).json() == {"values": values}
        state = client.get(f"/api/sessions/{session}").json()
        assert state["instruments"][1]["performance_controller_values"] == {"count": 2, "enabled": 0}
        # Bool -> integer keeps all existing range/default/scale fields identical.
        graph = saved["graph"]
        next(n for n in graph["nodes"] if n["id"] == "enabled")["params"]["controller_type"] = "integer"
        assert client.put(f'/api/patches/{saved["id"]}', json={"graph": graph}).status_code == 200
        assert client.put(endpoint, json={"values": values}).status_code == 409
        assert client.put(endpoint, json={"values": {"enabled": 1}}).status_code == 409
        assert client.post(f"/api/sessions/{session}/stop").status_code == 200
        assert client.put(endpoint, json={"values": {}}).json() == {"values": {}}
        compiled = client.post(f"/api/sessions/{session}/compile").json()
        assert compiled["manifest"]["performanceControllers"]["one"]["enabled"]["controller_type"] == "integer"
        assert compiled["manifest"]["performanceControllers"]["one"]["count"]["value"] == 0
        config = {"version": 21, "instruments": [{"id": "one", "patchId": saved["id"], "midiChannel": 1,
                                                    "performanceControllerValues": values}]}
        performance = client.post("/api/performances", json={"name": "Typed controllers", "config": config}).json()
        assert client.get(f'/api/performances/{performance["id"]}').json()["config"] == config


def test_performance_controller_midi_assignment_api_and_revisions(tmp_path):
    from backend.tests.csound_test_support import load_patch_fixture
    patch = load_patch_fixture("performance_controller_midi")
    with _client(tmp_path) as client:
        saved = client.post("/api/patches", json=patch.model_dump(mode="json", by_alias=True)).json()
        assert client.post("/api/sessions", json={"instruments": [{"id": "one", "patch_id": saved["id"],
            "midi_channel": 1, "performance_controller_midi_ccs": {"unknown": 21}}]}).status_code == 422
        created = client.post("/api/sessions", json={"instruments": [{"id": "one", "patch_id": saved["id"], "midi_channel": 1}]}).json()
        session = created["session_id"]
        endpoint = f"/api/sessions/{session}/instruments/one/performance-controllers"
        snapshot = client.get(endpoint).json()
        for invalid in [0, 51, 1.5, True, "21"]:
            assert client.patch(endpoint, json={"midi_ccs": {"setting": invalid}, "revisions": snapshot["revisions"]}).status_code == 422
        assert client.patch(endpoint, json={"midi_ccs": {"unknown": 1}}).status_code == 422
        with client.websocket_connect(f"/ws/sessions/{session}") as observer:
            changed = client.patch(endpoint, json={"midi_ccs": {"setting": 21}, "revisions": snapshot["revisions"]})
            assert changed.status_code == 200, changed.text
            event = observer.receive_json()
            assert event["sequence"] == 1 and event["type"] == "performance_controllers"
            assert event["payload"]["one"]["revisions"] == {"setting": snapshot["revisions"]["setting"] + 1}
            assert event["payload"]["one"]["midi_ccs"] == {"setting": 21}
            assert set(changed.json()["revisions"]) == set(snapshot["revisions"])
        assert changed.json()["midi_ccs"] == {"setting": 21}
        assert client.patch(endpoint, json={"values": {"setting": .3}, "revisions": snapshot["revisions"]}).status_code == 409
        assert client.put(endpoint, json={"values": {"setting": .7}}).json() == {"values": {"setting": .7}}
        assert client.get(endpoint).json()["midi_ccs"] == {"setting": 21}
        assert client.post(f"/api/sessions/{session}/start").status_code == 200
        snapshot = client.get(endpoint).json()
        changed = client.patch(endpoint, json={"midi_ccs": {"setting": 50}, "revisions": snapshot["revisions"]})
        assert changed.status_code == 200
        assert client.get(f"/api/sessions/{session}").json()["state"] == "running"
        assert client.get(f"/api/sessions/{session}/performance-controllers").json()["one"]["midi_ccs"] == {"setting": 50}


def test_controller_group_save_list_and_running_updates(tmp_path: Path) -> None:
    from backend.tests.test_performance_controllers import controller_patch

    with _client(tmp_path) as client:
        patch = controller_patch(params={"controller_group": "  Envelope  "}).model_dump(mode="json", by_alias=True)
        response = client.post("/api/patches", json=patch)
        assert response.status_code == 201, response.text
        saved = response.json()
        listed = next(item for item in client.get("/api/patches").json() if item["id"] == saved["id"])
        assert listed["performance_controllers"][0]["controller_group"] == "Envelope"
        session_response = client.post("/api/sessions", json={"instruments": [{
            "id": "one", "patch_id": saved["id"], "midi_channel": 1,
            "performance_controller_values": {"setting": 0.3}, "performance_controller_midi_ccs": {"setting": 12},
        }]})
        assert session_response.status_code == 201, session_response.text
        session = session_response.json()["session_id"]
        assert client.post(f"/api/sessions/{session}/start").status_code == 200
        saved["graph"]["nodes"][0]["params"]["controller_group"] = "Tone"
        changed = client.put(f"/api/patches/{saved['id']}", json=saved)
        assert changed.status_code == 200, changed.text
        endpoint = f"/api/sessions/{session}/instruments/one/performance-controllers"
        snapshot = client.get(endpoint).json()
        updated = client.patch(endpoint, json={"values": {"setting": 0.4}, "revisions": snapshot["revisions"]})
        assert updated.status_code == 200, updated.text
        assert updated.json()["values"]["setting"] == 0.4
        assert updated.json()["midi_ccs"]["setting"] == 12
        assert client.get(f"/api/sessions/{session}").json()["state"] == "running"
        assert client.post(f"/api/sessions/{session}/stop").status_code == 200


def _clip_score_config():
    from copy import deepcopy
    track = deepcopy(_score_fixture()["authored"])
    pattern = {"id": "clip-pattern", "name": "Score", "revision": 0, "kind": "pattern", "source": "score", "payload": track["pads"][0]}
    model = {"version": 1, "revision": 0, "end": 4 * 20160, "lanes": [{"id": track["id"], "source": "score", "cycleTicks": None,
        "definitions": [pattern], "clips": [{"id": "clip-window", "name": "Crop", "start": 0, "length": 20160, "offset": 0, "mode": "once", "children": [{"id": "clip-use", "definitionId": "clip-pattern"}]}]}]}
    return {"version": 23, "sequencer": {"scoreTracks": [track], "clipArrangement": model}}


def test_compact_clip_history_survives_save_autosave_and_native_bundle(tmp_path):
    from copy import deepcopy

    config = _clip_score_config()
    model = config["sequencer"]["clipArrangement"]
    model["revision"] = 1
    history = {
        "version": 2, "cursor": 1, "basis": deepcopy(model),
        "entries": [{"label": "Edit song end", "changes": [
            {"kind": "replace", "path": ["revision"], "before": 0, "after": 1},
            {"kind": "replace", "path": ["end"], "before": 3 * 20160, "after": model["end"]},
        ]}],
    }
    config["sequencer"]["clipHistory"] = history
    with _client(tmp_path) as client:
        created = client.post("/api/performances", json={"name": "Compact history", "config": config})
        assert created.status_code == 201, created.text
        endpoint = f"/api/performances/{created.json()['id']}"
        assert client.get(endpoint).json()["config"] == config
        updated = client.put(endpoint, json={"config": config})
        assert updated.status_code == 200, updated.text
        assert updated.json()["config"] == config
        state = {"version": 5, "sequencer": config["sequencer"]}
        saved = client.put("/api/app-state", json={"state": state})
        assert saved.status_code == 200, saved.text
        assert client.get("/api/app-state").json()["state"] == state
        payload = {
            "format": "orchestron.performance", "version": 1,
            "performance": {"name": "Compact history", "description": "", "config": config},
            "patch_definitions": [],
        }
        exported = client.post("/api/bundles/export/performance", json=payload)
        assert exported.status_code == 200, exported.text
        imported = client.post("/api/bundles/import/expand", content=exported.content,
                               headers={"X-File-Name": "history.orch.json", "Content-Type": "application/json"})
        assert imported.status_code == 200, imported.text
        assert imported.json()["performance"]["config"] == config


def test_clip_performance_round_trip_and_atomic_invalid_reference_rejection(tmp_path):
    from copy import deepcopy
    config = _clip_score_config()
    with _client(tmp_path) as client:
        response = client.post("/api/performances", json={"name": "Nested clips", "config": config})
        assert response.status_code == 201, response.text
        identity = response.json()["id"]
        assert client.get(f"/api/performances/{identity}").json()["config"] == config
        for mutation in ("reference", "overlap", "version", "duplicate", "timing", "note", "start", "malformed"):
            bad = deepcopy(config)
            lane = bad["sequencer"]["clipArrangement"]["lanes"][0]
            if mutation == "reference":
                lane["clips"][0]["children"][0]["definitionId"] = "missing"
            elif mutation == "overlap":
                lane["clips"].append({**deepcopy(lane["clips"][0]), "id": "overlap"})
            elif mutation == "version":
                bad["version"] = 22
            elif mutation == "duplicate":
                lane["definitions"].append(deepcopy(lane["definitions"][0]))
            elif mutation == "timing":
                bad["sequencer"]["scoreTracks"][0]["timing"]["beatRateNumerator"] = 0
            elif mutation == "note":
                lane["definitions"][0]["payload"]["notes"] = [None]
            elif mutation == "start":
                lane["clips"][0]["start"] = "invalid"
            else:
                lane["definitions"] = [None]
            rejected = client.put(f"/api/performances/{identity}", json={"config": bad})
            assert rejected.status_code == 422, rejected.text
            assert client.get(f"/api/performances/{identity}").json()["config"] == config


@pytest.mark.parametrize("event_source", ["midiFile", "score"])
@pytest.mark.parametrize("grouped", [0, 1, 2, 3])
def test_clip_exports_crop_score_sustain_at_fixed_window(tmp_path, event_source, grouped):
    payload = _performance_csd_export_payload()
    payload["eventSource"] = event_source
    authored = _clip_score_config()
    model = authored["sequencer"]["clipArrangement"]
    clips = model["lanes"][0]["clips"]
    clips.append({**clips[0], "id": "rest-window", "start": 20160, "children": [{"id": "rest-use", "restTicks": 20160}]})
    if grouped:
        authored["version"] = 32
        model.update(version=8, clipGroups=[{"id": "group", "label": "Clip Group", "memberIds": ["clip-window", "rest-window"]}])
    if grouped == 2:
        authored["version"], model["version"] = 33, 9
        model["clipGroups"].append({**model["clipGroups"][0], "id": "second-group"})
    if grouped == 3:
        authored["version"], model["version"] = 34, 10
        clips[0].update(mode="loop", placementCount=1)
    payload["performanceExport"]["performance"]["config"].update(authored)
    runtime = _score_fixture()["runtime"]
    runtime.update(pad_loop_enabled=True, pad_loop_sequence=[], queued_pad=None)
    length = runtime["pads"][0]["length_beats"]
    runtime["pads"][0]["notes"] = [{"id": "long", "pitch": 60, "velocity": 96, "start_ticks": 0, "duration_ticks": 2 * 20160}]
    runtime["clip_schedule"] = {"version": 1, "end": 2 * 20160, "clips": [{"id": "crop", "start": 0, "length": 10080, "offset": 10080, "mode": "once", "content": [{"pad": 0, "length": length * 20160}]}]}
    if grouped == 3:
        # The extended window contains half a placement followed by three silent half-beats.
        runtime["pads"][0]["length_beats"] = 1
        runtime["clip_schedule"]["version"] = 4
        runtime["clip_schedule"]["clips"][0].update(mode="loop", placement_count=1, length=2 * 20160, content=[{"pad": 0, "length": 20160}])
    payload["sequencerConfig"].update(tracks=[], score_tracks=[runtime], playback_start_step=0, playback_end_step=16)
    with _client(tmp_path) as client:
        response = client.post("/api/bundles/export/performance-csd", json=payload)
        assert response.status_code == 200, response.text
        with zipfile.ZipFile(BytesIO(response.content)) as archive:
            if event_source == "midiFile":
                events = [(tick, msg.type, msg.note) for tick, msg in _midi_messages_with_absolute_ticks(archive.read("Offline_Export/Offline_Export.mid")) if msg.type in {"note_on", "note_off"}]
                assert events == [(0, "note_on", 60), (240, "note_off", 60)]
            else:
                csd = archive.read("Offline_Export/Offline_Export.csd").decode()
                events = [list(map(float, line.split()[2:])) for line in csd.splitlines() if line.startswith("i 1 ")]
                assert events == [[0, .25, 60, 96]]


@pytest.mark.parametrize("muted", [False, True])
def test_clip_native_bundle_retains_shared_definitions_and_fixed_windows(tmp_path, muted):
    config = _clip_score_config()
    if muted:
        model = config["sequencer"]["clipArrangement"]
        config["version"], model["version"] = 36, 12
        model["lanes"][0]["clips"][0]["children"][0]["muted"] = True
    payload = {"format": "orchestron.performance", "version": 1,
        "performance": {"name": "Clip round trip", "description": "", "config": config}, "patch_definitions": []}
    with _client(tmp_path) as client:
        exported = client.post("/api/bundles/export/performance", json=payload)
        assert exported.status_code == 200, exported.text
        restored = client.post("/api/bundles/import/expand", content=exported.content,
            headers={"X-File-Name": "clips.orch.json", "Content-Type": "application/json"})
        assert restored.status_code == 200, restored.text
        assert restored.json()["performance"]["config"] == config


def test_clip_transposition_persistence_history_native_and_atomic_rejection(tmp_path):
    from copy import deepcopy
    config = json.loads((Path(__file__).parent / "fixtures/clip_transposition/performance.json").read_text())
    model = config["sequencer"]["clipArrangement"]
    config["sequencer"]["clipHistory"] = {"version": 2, "cursor": 1, "basis": deepcopy(model), "entries": [
        {"label": "Transpose", "changes": [{"kind": "replace", "path": ["revision"], "before": 0, "after": 1}]}]}
    with _client(tmp_path) as client:
        response = client.post("/api/performances", json={"name": "Shared transpose", "config": config})
        assert response.status_code == 201, response.text
        endpoint = f"/api/performances/{response.json()['id']}"
        assert client.get(endpoint).json()["config"] == config
        bad = deepcopy(config)
        bad["sequencer"]["clipArrangement"]["lanes"][0]["definitions"][0]["transposeProfileId"] = "missing"
        assert client.put(endpoint, json={"config": bad}).status_code == 422
        assert client.get(endpoint).json()["config"] == config
        state = {"version": 7, "sequencer": config["sequencer"]}
        assert client.put("/api/app-state", json={"state": state}).status_code == 200
        assert client.get("/api/app-state").json()["state"] == state
        payload = {"format": "orchestron.performance", "version": 1,
            "performance": {"name": "Shared transpose", "description": "", "config": config}, "patch_definitions": []}
        exported = client.post("/api/bundles/export/performance", json=payload)
        assert exported.status_code == 200, exported.text
        restored = client.post("/api/bundles/import/expand", content=exported.content,
            headers={"X-File-Name": "transpose.orch.json", "Content-Type": "application/json"})
        assert restored.status_code == 200, restored.text
        assert restored.json()["performance"]["config"] == config


@pytest.mark.parametrize("event_source", ["midiFile", "score"])
def test_transposed_clip_export_chases_and_releases_output_pitch(tmp_path, event_source):
    from backend.tests.test_clip_transposition import plan
    payload = _performance_csd_export_payload()
    payload["eventSource"] = event_source
    payload["performanceExport"]["performance"]["config"].update(_clip_score_config())
    runtime = _score_fixture()["runtime"]
    runtime.update(pad_loop_enabled=True, pad_loop_sequence=[], queued_pad=None)
    length = runtime["pads"][0]["length_beats"]
    runtime["pads"][0].update(scale_root="C", mode="ionian", notes=[
        {"id": "long", "pitch": 60, "velocity": 96, "start_ticks": 0, "duration_ticks": 40320}])
    runtime["clip_schedule"] = {"version": 2, "end": 40320, "transpose_plans": [plan(2, 12)], "clips": [
        {"id": "crop", "start": 0, "length": 10080, "offset": 10080, "mode": "once", "content": [
            {"pad": 0, "length": length * 20160, "transpose_refs": [0]}]}]}
    payload["sequencerConfig"].update(tracks=[], score_tracks=[runtime], playback_start_step=0, playback_end_step=16)
    with _client(tmp_path) as client:
        response = client.post("/api/bundles/export/performance-csd", json=payload)
        assert response.status_code == 200, response.text
        with zipfile.ZipFile(BytesIO(response.content)) as archive:
            if event_source == "midiFile":
                events = [(tick, msg.type, msg.note) for tick, msg in _midi_messages_with_absolute_ticks(archive.read("Offline_Export/Offline_Export.mid")) if msg.type in {"note_on", "note_off"}]
                assert events == [(0, "note_on", 76), (240, "note_off", 76)]
            else:
                csd = archive.read("Offline_Export/Offline_Export.csd").decode()
                assert [list(map(float, line.split()[2:])) for line in csd.splitlines() if line.startswith("i 1 ")] == [[0, .25, 76, 96]]


def test_instrument_automation_persistence_native_bundles_and_limits(tmp_path):
    from copy import deepcopy
    from backend.tests.test_instrument_automation import automation_document
    config = automation_document()
    with _client(tmp_path) as client:
        response = client.post("/api/performances", json={"name": "Instrument automation", "config": config})
        assert response.status_code == 201, response.text
        endpoint = f"/api/performances/{response.json()['id']}"
        assert client.get(endpoint).json()["config"] == config
        state = {"version": 6, "sequencer": config["sequencer"]}
        assert client.put("/api/app-state", json={"state": state}).status_code == 200
        assert client.get("/api/app-state").json()["state"] == state
        payload = {"format": "orchestron.performance", "version": 1, "performance": {"name": "Automation", "config": config}, "patch_definitions": []}
        exported = client.post("/api/bundles/export/performance", json=payload)
        assert exported.status_code == 200, exported.text
        restored = client.post("/api/bundles/import/expand", content=exported.content,
                               headers={"X-File-Name": "automation.orch.json", "Content-Type": "application/json"})
        assert restored.status_code == 200, restored.text
        assert restored.json()["performance"]["config"] == config
        bad = deepcopy(config)
        bad["sequencer"]["clipArrangement"]["lanes"][0]["definitions"][0]["payload"]["keypoints"] = [
            {"id": str(i), "position": i / 10, "value": 0} for i in range(11)]
        assert client.put(endpoint, json={"config": bad}).status_code == 422
        assert client.get(endpoint).json()["config"] == config


def test_running_song_applies_and_reverts_automation_to_new_notes_without_restarting(tmp_path, monkeypatch):
    import numpy as np
    from backend.tests.csound_test_support import load_patch_fixture
    from backend.tests.test_instrument_automation import automation_wire

    with _client(tmp_path) as client:
        monkeypatch.setenv("VISUALCSOUND_FORCE_MOCK_ENGINE", "false")
        patch = client.post("/api/patches", json=load_patch_fixture("performance_controller_midi").model_dump(mode="json"))
        assert patch.status_code == 201, patch.text
        session = client.post("/api/sessions", json={"instruments": [{"id": "one", "patch_id": patch.json()["id"],
            "midi_channel": 1, "performance_controller_midi_ccs": {"setting": 21}}]}).json()["session_id"]
        base = f"/api/sessions/{session}"
        assert client.post(base + "/compile").status_code == 200
        config = automation_wire(16 * 20160)
        config["tracks"] = [{"track_id": "notes", "instrument_id": "one", "midi_channel": 1, "pad_loop_enabled": True, "pad_loop_repeat": True,
            "pad_loop_sequence": [0], "pads": [{"pad_index": 0, "length_beats": 4, "steps": [60] * 16}]}]
        config["lane_output"] = {"revision": 1, "lanes": {"notes": {"solo": True}}}
        points = config["controller_tracks"][0]["pads"][0]["keypoints"]
        for point in points:
            point["value"] = 24
        start = client.post(base + "/sequencer/device-transport", json={"action": "play", "arranger": True, "config": config})
        assert start.status_code == 200, start.text
        assert client.app.state.container.session_service._sessions[session].worker.backend == "ctcsound"
        with client.websocket_connect(f"/ws/sessions/{session}/browser-clock") as socket:
            socket.send_json({"type": "claim_controller", "audio_context_sample_rate": 48000,
                "queue_low_water_frames": 1024, "queue_high_water_frames": 2048, "max_blocks_per_request": 256})
            assert socket.receive_json()["type"] == "stream_config"

            def next_notes():
                samples = []
                frames = 0
                while frames < 24000:
                    socket.send_json({"type": "request_render", "block_count": 256})
                    chunk = socket.receive_json()
                    assert chunk["type"] == "render_chunk", chunk
                    frames += chunk["target_frame_count"]
                    samples.append(np.frombuffer(socket.receive_bytes(), dtype="<f4").reshape(-1, 2))
                # Skip the held note at the boundary. This controller is sampled on note-on.
                return float(np.abs(np.concatenate(samples)[12000:]).max())

            quiet = next_notes()
            assert quiet > 0
            position = 0
            for value in [112, 24]:
                for point in points:
                    point["value"] = value
                update = client.put(base + "/sequencer/config", json=config)
                assert update.status_code == 200, update.text
                peak = next_notes()
                controls = client.get(base + "/instruments/one/performance-controllers").json()
                assert controls["values"]["setting"] == pytest.approx(value / 127)
                status = client.get(base + "/sequencer/status").json()
                assert status["running"] and status["arrangement_transport_subunit"] > position
                position = status["arrangement_transport_subunit"]
                assert peak == pytest.approx(quiet * value / 24, rel=0.05)


def test_instrument_automation_mapping_update_is_revision_checked_and_atomic(tmp_path, monkeypatch):
    from backend.tests.csound_test_support import load_patch_fixture
    from backend.tests.test_instrument_automation import automation_wire
    with _client(tmp_path) as client:
        patch = client.post("/api/patches", json=load_patch_fixture("performance_controller_midi").model_dump(mode="json", by_alias=True)).json()
        session = client.post("/api/sessions", json={"instruments": [{"id": "one", "patch_id": patch["id"],
            "midi_channel": 1, "performance_controller_midi_ccs": {"setting": 21}}]}).json()["session_id"]
        from backend.app.models.session import SessionSequencerConfigRequest
        worker = client.app.state.container.session_service._sessions[session].worker
        original_copy = SessionSequencerConfigRequest.model_copy
        def copy_outside_boundary(request, **kwargs):
            if kwargs.get("deep"):
                assert not worker._render_lock.locked()
            return original_copy(request, **kwargs)
        monkeypatch.setattr(SessionSequencerConfigRequest, "model_copy", copy_outside_boundary)
        config_url = f"/api/sessions/{session}/sequencer/config"
        endpoint = f"/api/sessions/{session}/instruments/one/performance-controllers"
        wire = automation_wire()
        assert client.put(config_url, json=wire).status_code == 200
        snapshot = client.get(endpoint).json()
        wire["controller_tracks"][0]["controller_number"] = 22
        assert client.put(config_url, json=wire).status_code == 422
        update = {"midi_ccs": {"setting": 22}, "revisions": snapshot["revisions"], "midi_revisions": snapshot["midi_revisions"], "sequencer_config": wire}
        changed = client.patch(endpoint, json=update)
        assert changed.status_code == 200, changed.text
        assert changed.json()["midi_ccs"] == {"setting": 22}
        assert client.patch(endpoint, json=update).status_code == 409
        bad = {**update, "revisions": changed.json()["revisions"], "midi_revisions": changed.json()["midi_revisions"], "midi_ccs": {"setting": 23}}
        assert client.patch(endpoint, json=bad).status_code == 422
        assert client.get(endpoint).json()["midi_ccs"] == {"setting": 22}


@pytest.mark.parametrize("event_source", ["midiFile", "score"])
@pytest.mark.parametrize("static_input", [False, True])
def test_instrument_automation_exports_preserve_long_curve_crop(tmp_path, event_source, static_input, monkeypatch):
    from backend.tests.csound_test_support import load_patch_fixture
    from backend.tests.test_instrument_automation import automation_wire, automation_document
    from backend.app.services.performance_export_splines import SplineCapture
    captured = []
    original = SplineCapture.validated
    def validate(capture, events):
        result = original(capture, events)
        captured.extend(span for spans in result.values() for span in spans)
        return result
    monkeypatch.setattr(SplineCapture, "validated", validate)
    payload = _performance_csd_export_payload()
    payload["eventSource"] = event_source
    patch = load_patch_fixture("performance_controller_midi").model_dump(mode="json", by_alias=True)
    payload["performanceExport"]["patch_definitions"] = [{**patch, "sourcePatchId": "patch-1"}]
    config = automation_document()
    config["instruments"] = [{"id": "one", "patchId": "patch-1", "midiChannel": 1, "performanceControllerMidiCCs": {"setting": 21}}]
    if static_input:
        patch["graph"]["nodes"][0].update(opcode="midictrl", params={"inum": 21})
        patch["graph"]["connections"][0]["from_port_id"] = "kval"
        config["instruments"][0]["performanceControllerMidiCCs"] = {}
    payload["performanceExport"]["performance"]["config"] = config
    wire = automation_wire(128 * 20160)
    wire["tracks"] = payload["sequencerConfig"]["tracks"]
    wire["playback_end_step"] = 32 * 8
    schedule = wire["controller_tracks"][0]["clip_schedule"]
    schedule["end"] = 32 * 20160
    schedule["clips"][0].update(offset=64 * 20160, length=32 * 20160)
    payload["sequencerConfig"] = wire
    with _client(tmp_path) as client:
        response = client.post("/api/bundles/export/performance-csd", json=payload)
        assert response.status_code == 200, response.text
    with zipfile.ZipFile(BytesIO(response.content)) as archive:
        if event_source == "midiFile":
            events = [(tick / 480 / 2, msg.value) for tick, msg in _midi_messages_with_absolute_ticks(archive.read("Offline_Export/Offline_Export.mid"))
                      if msg.type == "control_change" and msg.control == 21 and msg.channel == 0]
        else:
            from backend.app.services.compiler_orchestra import OrchestraEmitter
            index = OrchestraEmitter.score_controller_index(1, 21)
            csd = archive.read("Offline_Export/Offline_Export.csd").decode()
            setter = "i 9000 " if static_input else "i 1 "
            events = [(float(parts[2]), int(parts[5])) for line in csd.splitlines() if line.startswith(setter)
                      for parts in [line.split()] if len(parts) >= 6 and int(parts[4]) == index]
        movement = [(time, value) for time, value in events if value > 0]
        assert movement[0][1] in (63, 64)
        if event_source == "midiFile":
            assert 30 <= len(movement) <= 50
            assert 95 < movement[-1][1] < 110
        else:
            assert captured and all(span.duration == 128 * 20160 for span in captured)
            assert captured[0].first_offset == 64 * 20160
            assert "gi_vcs_spline_pads" in csd
        assert all(0 <= time <= 16 for time, _ in events)


@pytest.mark.parametrize("failure", ["preparation", "superseded", "arpeggiator"])
def test_instrument_automation_preparation_failure_retains_mapping_and_music(tmp_path, monkeypatch, failure):
    from backend.tests.csound_test_support import load_patch_fixture
    from backend.tests.test_instrument_automation import automation_wire
    with _client(tmp_path) as client:
        patch = client.post("/api/patches", json=load_patch_fixture("performance_controller_midi").model_dump(mode="json", by_alias=True)).json()
        session = client.post("/api/sessions", json={"instruments": [{"id": "one", "patch_id": patch["id"], "midi_channel": 1, "performance_controller_midi_ccs": {"setting": 21}}]}).json()["session_id"]
        endpoint = f"/api/sessions/{session}/instruments/one/performance-controllers"
        wire = automation_wire()
        assert client.put(f"/api/sessions/{session}/sequencer/config", json=wire).status_code == 200
        snapshot = client.get(endpoint).json()
        service = client.app.state.container.session_service
        runtime = service._sessions[session]
        old = runtime.sequencer.status()
        prepare = service._preparation.prepare
        async def fail(*args, **kwargs):
            if failure == "preparation":
                raise ValueError("intentional preparation failure")
            result = await prepare(*args, **kwargs)
            if failure == "arpeggiator":
                runtime.arpeggiator_generation += 1
            else:
                runtime.configuration_generation += 1
            return result
        monkeypatch.setattr(service._preparation, "prepare", fail)
        wire["expected_generation"] = client.get(f"/api/sessions/{session}/sequencer/config").json()["generation"]
        wire["controller_tracks"][0]["controller_number"] = 22
        response = client.patch(endpoint, json={"midi_ccs": {"setting": 22}, "revisions": snapshot["revisions"], "sequencer_config": wire})
        assert response.status_code == (422 if failure == "preparation" else 409), response.text
        assert client.get(endpoint).json() == snapshot
        assert runtime.sequencer.status() == old


def test_grouped_repetition_v26_persistence_native_and_rejection(tmp_path):
    from copy import deepcopy
    config = json.loads((Path(__file__).parent / "fixtures/clip_transposition/repetition_grouping.json").read_text())["after"]
    with _client(tmp_path) as client:
        response = client.post("/api/performances", json={"name": "Grouped repetitions", "config": config})
        assert response.status_code == 201, response.text
        endpoint = f"/api/performances/{response.json()['id']}"
        assert client.get(endpoint).json()["config"] == config
        for value in (True, -1, 1.5, 40320000001):
            bad = deepcopy(config)
            bad["sequencer"]["clipArrangement"]["lanes"][0]["clips"][0]["children"][0]["repeatIndex"] = value
            assert client.put(endpoint, json={"config": bad}).status_code == 422
        assert client.get(endpoint).json()["config"] == config
        state = {"version": 8, "sequencer": config["sequencer"]}
        assert client.put("/api/app-state", json={"state": state}).status_code == 200
        assert client.get("/api/app-state").json()["state"] == state
        old = deepcopy(config)
        old["version"] = 25
        assert client.put(endpoint, json={"config": old}).status_code == 422
        payload = {"format": "orchestron.performance", "version": 1,
            "performance": {"name": "Grouped repetitions", "description": "", "config": config}, "patch_definitions": []}
        exported = client.post("/api/bundles/export/performance", json=payload)
        assert exported.status_code == 200, exported.text
        restored = client.post("/api/bundles/import/expand", content=exported.content,
            headers={"X-File-Name": "grouped.orch.json", "Content-Type": "application/json"})
        assert restored.status_code == 200, restored.text
        assert restored.json()["performance"]["config"] == config


@pytest.mark.parametrize("event_source", ["midiFile", "score"])
def test_grouped_repetition_export_preserves_each_pitch(tmp_path, event_source):
    fixture = json.loads((Path(__file__).parent / "fixtures/clip_transposition/repetition_grouping.json").read_text())
    payload = _performance_csd_export_payload()
    payload["eventSource"] = event_source
    config = payload["performanceExport"]["performance"]["config"]
    assignments = config["instruments"]
    config.update(fixture["after"])
    config["instruments"] = assignments
    runtime = _score_fixture()["runtime"]
    runtime.update(pad_loop_enabled=True, pad_loop_sequence=[], queued_pad=None)
    runtime["pads"][0].update(length_beats=4, scale_root="C", mode="ionian", notes=[
        {"id": "grouped", "pitch": 60, "velocity": 96, "start_ticks": 0, "duration_ticks": 20160}])
    runtime["clip_schedule"] = fixture["afterSchedule"]
    payload["sequencerConfig"].update(tracks=[], score_tracks=[runtime], playback_start_step=0, playback_end_step=128)
    with _client(tmp_path) as client:
        response = client.post("/api/bundles/export/performance-csd", json=payload)
        assert response.status_code == 200, response.text
        with zipfile.ZipFile(BytesIO(response.content)) as archive:
            if event_source == "midiFile":
                events = [(tick, msg.type, msg.note) for tick, msg in _midi_messages_with_absolute_ticks(archive.read("Offline_Export/Offline_Export.mid")) if msg.type in {"note_on", "note_off"}]
                assert events == [(tick, kind, pitch) for index, pitch in enumerate([61, 66, 74, 58]) for tick, kind in [(index * 1920, "note_on"), (index * 1920 + 480, "note_off")]]
            else:
                csd = archive.read("Offline_Export/Offline_Export.csd").decode()
                assert [list(map(float, line.split()[2:])) for line in csd.splitlines() if line.startswith("i 1 ")] == [[index * 2, .5, pitch, 96] for index, pitch in enumerate([61, 66, 74, 58])]


def test_empty_four_beat_clip_persists_without_a_pattern_reference(tmp_path):
    config = _clip_score_config()
    lane = config["sequencer"]["clipArrangement"]["lanes"][0]
    lane["clips"][0].update(length=4 * 20160, offset=0, mode="once",
                            children=[{"id": "empty-clip-rest", "restTicks": 4 * 20160}])
    with _client(tmp_path) as client:
        response = client.post("/api/performances", json={"name": "Empty clip", "config": config})
        assert response.status_code == 201, response.text
        assert client.get(f"/api/performances/{response.json()['id']}").json()["config"] == config


def test_clip_capacity_audition_api_preserves_authored_schedule(tmp_path):
    from copy import deepcopy
    from backend.tests.test_clip_arrangement import capacity_audition_config
    config = capacity_audition_config()
    with _client(tmp_path) as client:
        session_id = _create_running_session(client, patch_name="Capacity audition")
        base = f"/api/sessions/{session_id}/sequencer"
        response = client.put(base + "/config", json=config)
        assert response.status_code == 200, response.text
        start = {"action": "workspace_start", "gesture_id": "capacity", "revision": 1,
                 "track_ids": ["lead"], "sequence": [512], "clip_context": True}
        response = client.post(base + "/audition", json=start)
        assert response.status_code == 200, response.text
        assert response.json()["auditions"]["lead"]["workspace_active"]
        invalid = deepcopy(config)
        invalid["tracks"][0]["clip_schedule"]["clips"][0]["content"][0]["pad"] = 512
        assert client.put(base + "/config", json=invalid).status_code == 422
        assert client.post(base + "/audition", json={**start, "clip_context": False}).status_code == 422
        response = client.post(base + "/audition", json={"action": "workspace_end", "gesture_id": "capacity",
                                                        "revision": 2, "track_ids": ["lead"]})
        assert response.status_code == 200, response.text
        assert not response.json()["auditions"]


def test_live_launcher_queues_saved_clip_slots_past_eight(tmp_path):
    from backend.tests.test_clip_arrangement import capacity_audition_config

    with _client(tmp_path) as client:
        session = _create_running_session(client, patch_name="Live patterns")
        base = f"/api/sessions/{session}/sequencer"
        assert client.put(base + "/config", json=capacity_audition_config()).status_code == 200
        launch = {"action": "workspace_start", "gesture_id": "live-launcher", "track_ids": ["lead"]}
        def play(slot, revision):
            response = client.post(base + "/audition", json={**launch, "sequence": [slot], "revision": revision})
            assert response.status_code == 200, response.text
            return response.json()["auditions"]["lead"]

        assert play(8, 1)["workspace_sequence"] == [8]
        queued = play(511, 2)
        assert queued["workspace_sequence"] == [8]
        assert queued["workspace_pending_sequence"] == [511]
        assert play(9, 3)["workspace_pending_sequence"] == [9]
        ended = client.post(base + "/audition", json={**launch, "action": "workspace_end", "revision": 4})
        assert ended.status_code == 200
        status = client.get(base + "/status").json()
        assert not status["auditions"]
        assert status["workspace_revisions"] == {"lead": 4}
        assert client.post(base + "/audition", json={**launch, "sequence": [8], "revision": 3}).status_code == 409
        assert play(8, 5)["workspace_sequence"] == [8]


def test_clip_capacity_audition_native_pcm_survives_failed_prepare(tmp_path, monkeypatch):
    import numpy as np
    from backend.tests.csound_test_support import load_patch_fixture
    from backend.tests.test_clip_arrangement import capacity_audition_config
    with _client(tmp_path) as client:
        monkeypatch.setenv("VISUALCSOUND_FORCE_MOCK_ENGINE", "false")
        patch = client.post("/api/patches", json=load_patch_fixture("velocity_if").model_dump(mode="json")).json()
        session = client.post("/api/sessions", json={"patch_id": patch["id"]}).json()["session_id"]
        assert client.post(f"/api/sessions/{session}/compile").status_code == 200
        base = f"/api/sessions/{session}/sequencer"
        config = capacity_audition_config()
        assert client.post(base + "/device-transport", json={"action": "play", "arranger": True, "config": config}).status_code == 200
        service = client.app.state.container.session_service
        assert service._sessions[session].worker.backend == "ctcsound"
        with client.websocket_connect(f"/ws/sessions/{session}/browser-clock") as socket:
            socket.send_json({"type": "claim_controller", "audio_context_sample_rate": 48000,
                "queue_low_water_frames": 1024, "queue_high_water_frames": 2048, "max_blocks_per_request": 512})
            assert socket.receive_json()["type"] == "stream_config"
            socket.send_json({"type": "audition", "request_id": "start", "action": "workspace_start", "track_ids": ["lead"],
                "sequence": [512], "clip_context": True, "gesture_id": "capacity", "revision": 1})
            assert socket.receive_json()["type"] == "sequencer_status"

            def render_seconds(seconds):
                frames, peak = 0, 0.0
                while frames < 48000 * seconds:
                    socket.send_json({"type": "request_render", "block_count": 512})
                    metadata = socket.receive_json()
                    assert metadata["type"] == "render_chunk", metadata
                    samples = np.frombuffer(socket.receive_bytes(), dtype="<f4")
                    assert np.isfinite(samples).all()
                    peak = max(peak, float(np.max(np.abs(samples))))
                    frames += metadata["target_frame_count"]
                    assert len(metadata["transport_events"]) < 128
                return peak

            assert render_seconds(10) > .001
            async def failed_prepare(*_args, **_kwargs):
                raise RuntimeError("deliberate capacity preparation failure")
            with monkeypatch.context() as scoped:
                scoped.setattr(service._preparation, "prepare", failed_prepare)
                assert client.put(base + "/config", json=config).status_code == 500
            assert render_seconds(10) > .001
            assert client.get(base + "/status").json()["auditions"]["lead"]["workspace_active"]
            socket.send_json({"type": "audition", "request_id": "end", "action": "workspace_end", "track_ids": ["lead"],
                "gesture_id": "capacity", "revision": 2})
            assert socket.receive_json()["type"] == "sequencer_status"
            render_seconds(1)  # Drain release tails after the finite song already ended.
            assert render_seconds(1) < .00001


def test_browser_clock_clip_drummer_with_cli_row_ids_and_twelve_patterns(tmp_path):
    rows = ["drumrow:rhythm:rhythm:key35:kick", "drumrow:rhythm:rhythm:key37:stick"]
    config = {"playback_end_step": 32, "tracks": [{
        "track_id": row, "midi_channel": 1, "enabled": False, "pad_loop_enabled": True,
        "pads": [{"pad_index": i, "length_beats": 4, "steps": [key, None, None, None]} for i in range(12)],
        "clip_schedule": {"end": 80640, "clips": [{"id": "last-pattern", "start": 0,
            "length": 80640, "content": [{"pad": 11, "length": 80640}]}]},
    } for row, key in zip(rows, [35, 37])],
        "lane_output": {"revision": 1, "lanes": {"rhythm": {"mute": False, "solo": True}}}}
    with _client(tmp_path) as client:
        session = _create_running_session(client)
        base = f"/api/sessions/{session}/sequencer"
        # A partial row selection must still be rejected as an incomplete device.
        response = client.post(base + "/device-transport", json={"action": "play", "track_ids": rows[:1], "config": config})
        assert response.status_code == 422
        with client.websocket_connect(f"/ws/sessions/{session}/browser-clock") as socket:
            socket.send_json({"type": "claim_controller", "audio_context_sample_rate": 48000,
                "queue_low_water_frames": 1024, "queue_high_water_frames": 2048, "max_blocks_per_request": 8})
            assert socket.receive_json()["type"] == "stream_config"
            for target in [{"arranger": True}, {"track_ids": rows}]:
                socket.send_json({"type": "device_transport", "request_id": "play", "action": "play", "config": config, **target})
                response = socket.receive_json()
                assert response["type"] == "sequencer_status", response
                status = response["sequencer_status"]
                assert all(t["enabled"] and t["active_pad"] == 11 for t in status["tracks"])
                assert set(status["lane_output"]["lanes"]) == {"rhythm"}
                socket.send_json({"type": "device_transport", "request_id": "stop", "action": "stop", **target})
                response = socket.receive_json()
                assert response["type"] == "sequencer_status", response
                assert not any(t["enabled"] for t in response["sequencer_status"]["tracks"])


@pytest.mark.parametrize("enabled,reason", [(True, "native_backend_unavailable"), (False, "parallel_disabled")])
def test_public_parallel_opt_in_retains_native_and_operator_fallback(tmp_path, monkeypatch, enabled, reason):
    monkeypatch.setenv("VISUALCSOUND_PARALLEL_PLAYBACK_ENABLED", str(enabled).lower())
    with _client(tmp_path) as client:
        patch = client.post("/api/patches", json=_audio_source_patch_payload()).json()
        response = client.post("/api/sessions", json={"patch_id": patch["id"], "renderer_mode": "auto",
            "browser_settings": {"playbackMode": "auto"}, "allow_unqualified": True, "qualifications": [{"approved": True}]})
        assert response.status_code == 201
        identity = response.json()["session_id"]
        started = client.post(f"/api/sessions/{identity}/start")
        assert started.status_code == 200, started.text
        renderer = client.get(f"/api/sessions/{identity}").json()["renderer"]
        assert renderer["selected"] == "single" and not renderer["qualified"]
        assert renderer["fallback_reason"] == reason
        worker = client.app.state.container.session_service._sessions[identity].worker
        assert not worker._coordinator.process_ids and worker._coordinator.shared_memory_name is None
        assert not worker.options.allow_unqualified
        assert client.post("/api/sessions", json={"patch_id": patch["id"], "renderer_mode": "parallel"}).status_code == 422


def test_public_parallel_batch_size_validation_and_session_isolation(tmp_path, monkeypatch):
    from backend.app.engine.csound_worker import CsoundWorker
    from backend.app.engine.csound_process import run_csound_process

    monkeypatch.setenv("VISUALCSOUND_PARALLEL_RENDER_BATCH_FRAMES", "128")
    with _client(tmp_path) as client:
        patch = client.post("/api/patches", json=_audio_source_patch_payload()).json()
        payload = {"patch_id": patch["id"], "renderer_mode": "auto"}
        service = client.app.state.container.session_service
        for value in (31, 1025, 128.5, "256", True):
            response = client.post("/api/sessions", json={**payload, "parallel_batch_frames": value})
            assert response.status_code == 422, response.text
        for value in (None, 32, 255, 1024):
            response = client.post("/api/sessions", json={**payload, "parallel_batch_frames": value})
            assert response.status_code == 201, response.text
            identity = response.json()["session_id"]
            worker = service._sessions[identity].worker
            assert worker.options.policy.coordination_frames == (128 if value is None else value)
            # Public sessions use the normal worker entry point (Rust by default).
            assert worker._coordinator._target is run_csound_process
            assert not worker._coordinator.process_ids
            client.delete(f"/api/sessions/{identity}")
        response = client.post("/api/sessions", json={"patch_id": patch["id"], "parallel_batch_frames": 1024})
        assert response.status_code == 201
        assert type(service._sessions[response.json()["session_id"]].worker) is CsoundWorker


def test_engine_stats_observation_has_no_idle_or_audio_side_effects(tmp_path, monkeypatch):
    with _client(tmp_path) as client:
        identity = _create_running_session(client)
        service = client.app.state.container.session_service
        runtime = service._sessions[identity]
        activity = service._session_last_activity[identity]
        cursor = runtime.worker.render_sample_cursor
        calls = []
        monkeypatch.setattr(runtime.engine_stats, "sample", lambda **kwargs: calls.append(kwargs) or dict(
            available=True, scope="server_process", process_percent=45., cpus=[], sample_seconds=1.))
        response = client.get(f"/api/sessions/{identity}/engine-stats")
        assert response.status_code == 200
        assert response.json()["process_percent"] == 45.
        assert response.json()["renderer"] is None
        assert calls == [{"running": True, "assignments": ()}]
        assert runtime.worker.render_sample_cursor == cursor
        assert service._session_last_activity[identity] == activity
        assert client.delete(f"/api/sessions/{identity}").status_code == 204
        assert client.get(f"/api/sessions/{identity}/engine-stats").status_code == 404


def test_engine_stats_reports_released_voice_slot_with_initial_workers_still_assigned(tmp_path, monkeypatch):
    from dataclasses import replace
    from backend.tests.csound_test_support import load_patch_fixture
    from backend.tests.session_parallel_support import options, unpinned_test_workers
    from backend.tests.test_compiler_voice_independence import change_placement_during_chord_and_release, routes

    unpinned_test_workers(monkeypatch)
    settings = replace(options("parallel", coordination_frames=256), graph_selection=True, costs=None)
    with _client(tmp_path, renderer_options=settings) as client:
        monkeypatch.setenv("VISUALCSOUND_FORCE_MOCK_ENGINE", "false")
        monkeypatch.delenv("VISUALCSOUND_PARALLEL_WORKER", raising=False)
        patch = load_patch_fixture("enough")
        patch_id = client.post("/api/patches", json=patch.model_dump(mode="json", by_alias=True)).json()["id"]
        created = client.post("/api/sessions", json=dict(instruments=[
            dict(id="live", patch_id=patch_id, midi_channel=7)], engine_config=dict(sr=48000, ksmps=16),
            audio_graph=dict(masterId="$master", routes=routes())))
        assert created.status_code == 201, created.text
        identity = created.json()["session_id"]
        worker = client.app.state.container.session_service._sessions[identity].worker
        worker._coordinator._target = change_placement_during_chord_and_release
        started = client.post(f"/api/sessions/{identity}/start")
        assert started.status_code == 200, started.text
        startup_pids = worker._coordinator.process_ids
        with client.websocket_connect(f"/ws/sessions/{identity}/browser-clock") as socket:
            socket.send_json(dict(type="claim_controller", audio_context_sample_rate=48000,
                queue_low_water_frames=1024, queue_high_water_frames=2048, max_blocks_per_request=128))
            assert socket.receive_json()["type"] == "stream_config"
            for blocks, released in ((64, False), (128, True)):
                socket.send_json(dict(type="request_render", block_count=blocks))
                assert socket.receive_json()["type"] == "render_chunk"
                assert len(socket.receive_bytes()) == blocks * 16 * 2 * 4
                response = client.get(f"/api/sessions/{identity}/engine-stats")
                assert response.status_code == 200, response.text
                renderer = response.json()["renderer"]
                assert renderer["worker_count"] == 2 and renderer["voice_helpers_reserved"] == 1
                status = renderer["voice_banks"]["7"]
                assert status["activation_sample"] == 512
                assert (status["release_sample"] is not None) == released
                assert worker._coordinator.process_ids == startup_pids
            socket.send_json(dict(type="release_controller"))


@pytest.mark.parametrize("case", ["two", "bypass", "midi_initialization"])
@pytest.mark.parametrize("coordination_frames", [32, 128, 256, 1024])
def test_public_graph_selection_without_catalog_preserves_default_and_rollback(tmp_path, monkeypatch, case, coordination_frames):
    from backend.tests.session_parallel_support import unpinned_test_workers
    unpinned_test_workers(monkeypatch)
    from dataclasses import replace
    from backend.app.engine.csound_worker import CsoundWorker
    from backend.tests.session_parallel_support import options, create_session
    from backend.tests.test_rust_worker import require_rust_worker

    monkeypatch.delenv("VISUALCSOUND_PARALLEL_WORKER", raising=False)

    with _client(tmp_path) as client:
        monkeypatch.setenv("VISUALCSOUND_FORCE_MOCK_ENGINE", "false")
        identity = create_session(client, case=case, start=False)
        assert client.post(f"/api/sessions/{identity}/compile").status_code == 200
        service = client.app.state.container.session_service
        original = service._sessions[identity]
        policy = options("auto")
        browser = {"playbackMode": "listening", "maxBlocksPerRequest": 74}
        assert service._settings.parallel_qualification_file is None
        release_options = service._render_release.options
        # Controlled capacity, just like other native integration tests; no
        # platform/performance claim or capacity detection override ships.
        monkeypatch.setattr(service._render_release, "options", lambda settings, **kwargs: replace(release_options(settings, **kwargs), admission=policy.admission))
        payload = {"instruments": [i.model_dump(mode="json") for i in original.instruments],
                   "audio_graph": original.audio_graph.model_dump(mode="json", by_alias=True),
                   "mixer": original.mixer.model_dump(mode="json", by_alias=True)}
        default_id = client.post("/api/sessions", json=payload).json()["session_id"]
        assert type(service._sessions[default_id].worker) is CsoundWorker
        selected = client.post("/api/sessions", json={**payload, "renderer_mode": "auto", "browser_settings": browser,
            "parallel_batch_frames": coordination_frames}).json()["session_id"]
        # This child wrapper fails if public PCM ever executes the deprecated loop.
        service._sessions[selected].worker._coordinator._target = require_rust_worker
        response = client.post(f"/api/sessions/{selected}/start")
        assert response.status_code == 200, response.text
        assert client.get(f"/api/sessions/{selected}").json()["renderer"]["coordination_frames"] == coordination_frames
        worker = service._sessions[selected].worker
        assert not worker.renderer_diagnostics["qualified"]
        assert worker.options.graph_selection and not worker.options.allow_unqualified
        assert worker.renderer_diagnostics["selected"] == "parallel", str(worker.renderer_diagnostics)
        assert worker._coordinator.process_ids
        canonical = service._sessions[selected].compile_artifact
        assert canonical.orc == original.compile_artifact.orc and canonical.manifest == original.compile_artifact.manifest
        # Startup alone does not drain mixer writes. Exercise the first PCM
        # request and live Master-insert bypass updates through the public path.
        with client.websocket_connect(f"/ws/sessions/{selected}/browser-clock") as socket:
            socket.send_json({"type": "claim_controller", "audio_context_sample_rate": 48000,
                "queue_low_water_frames": 1024, "queue_high_water_frames": 2048, "max_blocks_per_request": 512})
            assert socket.receive_json()["type"] == "stream_config"
            for index in range(3 if case == "bypass" else 1):
                if index:
                    response = client.put(f"/api/sessions/{selected}/mixer",
                        json={"strips": {"masterInsert": {"bypass": index == 1}}})
                    assert response.status_code == 200, response.text
                socket.send_json({"type": "request_render", "block_count": 16})
                metadata = socket.receive_json()
                assert metadata["type"] == "render_chunk", metadata
                assert metadata["engine_sample_start"] == index * 512
                assert len(socket.receive_bytes()) == 512 * 2 * 4
            socket.send_json({"type": "release_controller"})
        assert client.post(f"/api/sessions/{selected}/stop").status_code == 200
        assert not worker._coordinator.process_ids and worker._coordinator.shared_memory_name is None
        # Rollback applies at the next explicit compile/start, without replacing
        # a running renderer or editing authored performance data.
        service._settings.parallel_playback_enabled = False
        assert client.post(f"/api/sessions/{selected}/start").status_code == 200
        assert worker.renderer_diagnostics["selected"] == "single"
        assert worker.renderer_diagnostics["fallback_reason"] == "parallel_disabled"
        assert not worker._coordinator.process_ids
        fallback = client.post("/api/sessions", json={**payload, "renderer_mode": "auto", "browser_settings": browser}).json()["session_id"]
        assert client.post(f"/api/sessions/{fallback}/start").status_code == 200
        assert service._sessions[fallback].worker.renderer_diagnostics["fallback_reason"] == "parallel_disabled"


@pytest.mark.parametrize("mode", ["python", "missing", "stale", "invalid"])
def test_public_parallel_worker_rollback_and_startup_failure(tmp_path, monkeypatch, mode):
    from dataclasses import replace
    from functools import partial
    from backend.tests.session_parallel_support import options, create_session, unpinned_test_workers
    from backend.tests.test_rust_worker import worker_with_library

    unpinned_test_workers(monkeypatch)
    monkeypatch.setenv("VISUALCSOUND_PARALLEL_WORKER", mode if mode in {"python", "invalid"} else "rust")
    with _client(tmp_path) as client:
        monkeypatch.setenv("VISUALCSOUND_FORCE_MOCK_ENGINE", "false")
        identity = create_session(client, start=False)
        service = client.app.state.container.session_service
        original = service._sessions[identity]
        release_options = service._render_release.options
        admission = options().admission
        monkeypatch.setattr(service._render_release, "options", lambda settings, **kwargs:
            replace(release_options(settings, **kwargs), admission=admission))
        response = client.post("/api/sessions", json={"renderer_mode": "auto",
            "instruments": [i.model_dump(mode="json") for i in original.instruments],
            "audio_graph": original.audio_graph.model_dump(mode="json", by_alias=True),
            "mixer": original.mixer.model_dump(mode="json", by_alias=True)})
        assert response.status_code == 201, response.text
        selected = response.json()["session_id"]
        worker = service._sessions[selected].worker
        if mode in {"missing", "stale"}:
            library = tmp_path / "unusable.so"
            if mode == "stale":
                library.write_bytes(b"outdated")
                library.with_suffix(".so.json").write_text("{}")
            worker._coordinator._target = partial(worker_with_library, library=str(library))
        response = client.post(f"/api/sessions/{selected}/start")
        assert response.status_code == 200, response.text
        diagnostics = client.get(f"/api/sessions/{selected}").json()["renderer"]
        if mode == "python":
            assert diagnostics["selected"] == "parallel", diagnostics
            with client.websocket_connect(f"/ws/sessions/{selected}/browser-clock") as socket:
                socket.send_json({"type": "claim_controller", "audio_context_sample_rate": 48000,
                    "queue_low_water_frames": 1024, "queue_high_water_frames": 2048, "max_blocks_per_request": 512})
                assert socket.receive_json()["type"] == "stream_config"
                socket.send_json({"type": "request_render", "block_count": 16})
                assert socket.receive_json()["type"] == "render_chunk"
                assert len(socket.receive_bytes()) == 512 * 2 * 4
        else:
            assert diagnostics["selected"] == "single", diagnostics
            reason = "must be rust or python" if mode == "invalid" else "Rust parallel worker unavailable or stale"
            assert reason in diagnostics["fallback_reason"]
            assert not worker._coordinator.process_ids and worker._coordinator.shared_memory_name is None
        assert client.post(f"/api/sessions/{selected}/stop").status_code == 200
        assert not worker._coordinator.process_ids and not admission.leases


@pytest.mark.parametrize("rack, workers", [("grain_of_salt", 6), ("dronie_boy", 3)])
def test_granular_rack_public_parallel_selection_and_default(tmp_path, monkeypatch, rack, workers):
    from backend.tests.session_parallel_support import unpinned_test_workers
    unpinned_test_workers(monkeypatch)
    from dataclasses import replace
    from backend.app.engine.csound_worker import CsoundWorker
    from backend.tests.grain_render_support import dronie_inputs, grain_inputs
    from backend.tests.session_parallel_support import options

    with _client(tmp_path) as client:
        monkeypatch.setenv('VISUALCSOUND_FORCE_MOCK_ENGINE', 'false')
        targets, graph, mixer = dronie_inputs() if rack == "dronie_boy" else grain_inputs()
        assignments, saved = [], {}
        for target in targets:
            if target.patch.id not in saved:
                result = client.post('/api/patches', json={'name': target.patch.name,
                    'always_on': target.always_on, 'graph': target.patch.graph.model_dump(mode='json')})
                assert result.status_code == 201, result.text
                saved[target.patch.id] = result.json()['id']
            assignments.append({'id': target.assignment_id, 'patch_id': saved[target.patch.id],
                'midi_channel': target.midi_channel,
                'performance_controller_values': target.performance_controller_values})
        payload = {'instruments': assignments, 'audio_graph': graph.model_dump(mode='json', by_alias=True),
                   'mixer': mixer.model_dump(mode='json', by_alias=True)}
        service = client.app.state.container.session_service
        single = client.post('/api/sessions', json=payload)
        assert single.status_code == 201, single.text
        assert type(service._sessions[single.json()['session_id']].worker) is CsoundWorker
        original = service._render_release.options
        admission = options().admission
        monkeypatch.setattr(service._render_release, 'options', lambda *a, **kw: replace(original(*a, **kw), admission=admission))
        selected = client.post('/api/sessions', json={**payload, 'renderer_mode': 'auto'})
        assert selected.status_code == 201, selected.text
        identity = selected.json()['session_id']
        started = client.post(f'/api/sessions/{identity}/start')
        assert started.status_code == 200, started.text
        info = client.get(f'/api/sessions/{identity}').json()
        assert info['renderer']['selected'] == 'parallel', info['renderer']
        assert info['renderer']['worker_count'] == workers
        assert info['renderer']['fallback_reason'] is None
        assert info['renderer']['coordination_frames'] == 256
        with client.websocket_connect(f'/ws/sessions/{identity}/browser-clock') as socket:
            socket.send_json({'type': 'claim_controller', 'audio_context_sample_rate': 48000,
                'queue_low_water_frames': 1024, 'queue_high_water_frames': 2048, 'max_blocks_per_request': 512})
            assert socket.receive_json()['type'] == 'stream_config'
            socket.send_json({'type': 'request_render', 'block_count': 16})
            assert socket.receive_json()['type'] == 'render_chunk'
            assert len(socket.receive_bytes()) == 16 * service._sessions[identity].engine_config.ksmps * 2 * 4
        assert client.post(f'/api/sessions/{identity}/stop').status_code == 200
        worker = service._sessions[identity].worker
        assert not worker._coordinator.process_ids and not admission.leases


def _sample_player_api_payload(client, filename="mono.wav"):
    from backend.tests.csound_test_support import load_patch_fixture
    from backend.tests.test_sample_player import SAMPLES
    import shutil

    if not shutil.which("ffmpeg") or not shutil.which("ffprobe"):
        pytest.skip("FFmpeg and FFprobe are required for sample ingestion tests.")
    patch = load_patch_fixture("sample_player")
    created = client.post("/api/patches", json=patch.model_dump(mode="json", by_alias=True))
    assert created.status_code == 201, created.text
    uploaded = client.post("/api/assets/samples", content=(SAMPLES / filename).read_bytes(),
                           headers={"X-File-Name": filename})
    assert uploaded.status_code == 201, uploaded.text
    sample = uploaded.json()
    assert client.get("/api/patches").json()[0]["has_sample_player"]
    payload = _performance_csd_export_payload()
    exported = payload["performanceExport"]
    exported["patch_definitions"][0].update(sourcePatchId=created.json()["id"], name=patch.name,
                                            graph=patch.graph.model_dump(mode="json", by_alias=True))
    instrument = {"id": "kit-a", "patchId": created.json()["id"], "midiChannel": 1,
                  "sampleMap": {"version": 1, "entries": [{"note": 60, "assetId": sample["asset_id"]}]}}
    exported["performance"]["config"].update(version=27, instruments=[instrument],
                                             sampleAssets={sample["asset_id"]: sample["asset"]})
    return payload, sample


def test_parallel_sampler_preview_panic_and_replicated_table_fallback(tmp_path, monkeypatch):
    from dataclasses import replace
    import numpy as np

    from backend.app.engine.sample_voices import parse_bindings
    from backend.tests.session_parallel_support import options, unpinned_test_workers
    from backend.tests.test_sample_player import SAMPLES, render

    unpinned_test_workers(monkeypatch)
    settings = replace(options(), costs=None, graph_selection=True, allow_unqualified=False)
    with _client(tmp_path, renderer_options=settings) as client:
        monkeypatch.setenv("VISUALCSOUND_FORCE_MOCK_ENGINE", "false")
        payload, mono = _sample_player_api_payload(client, "long.wav")
        patch_id = payload["performanceExport"]["performance"]["config"]["instruments"][0]["patchId"]
        response = client.post("/api/assets/samples", content=(SAMPLES / "stereo.wav").read_bytes(),
                               headers={"X-File-Name": "stereo.wav"})
        assert response.status_code == 201, response.text
        stereo = response.json()
        assets = {s["asset_id"]: s["asset"] for s in (mono, stereo)}
        maps = {"first": {60: mono}, "second": {60: stereo, 61: mono}, "empty": {}}
        rack = [dict(id=name, patch_id=patch_id, midi_channel=channel, sample_map={"version": 1,
                     "entries": [{"note": note, "assetId": sample["asset_id"]} for note, sample in notes.items()]})
                for channel, (name, notes) in enumerate(maps.items(), 1)]
        routes = [dict(id=f"{name}-{side}", sourceId=name, sourcePort=f"$direct.{side}",
                       targetId="$master", targetPort=side) for name in maps for side in ("left", "right")]
        created = client.post("/api/sessions", json=dict(instruments=rack, sample_assets=assets,
                              audio_graph={"masterId": "$master", "routes": routes}, renderer_mode="auto"))
        assert created.status_code == 201, created.text
        identity = created.json()["session_id"]
        url = f"/api/sessions/{identity}"
        worker = client.app.state.container.session_service._sessions[identity].worker

        def preview(name, action):
            response = client.post(f"{url}/instruments/{name}/sample-preview",
                                   json={"action": action, "gesture": "press", "note": 60})
            assert response.status_code == 204, response.text

        def capture():
            block = worker.runtime_ksmps
            preview("first", "start")
            mono_pcm = render(worker, 4096, block=block)
            assert np.max(abs(mono_pcm)) > .01 and np.array_equal(mono_pcm[:, 0], mono_pcm[:, 1])
            preview("second", "start")
            preview("first", "stop")
            stereo_pcm = render(worker, 4096, block=block)
            assert not np.array_equal(stereo_pcm[:, 0], stereo_pcm[:, 1])
            assert {v.channel for v in worker._sample_voices.active.values()} == {2}
            assert client.post(url + "/panic").status_code == 200
            faded = render(worker, 4096, block=block)
            assert not np.any(faded[-block:]) and not worker._sample_voices.active
            return np.concatenate([mono_pcm, stereo_pcm, faded])

        started = client.post(url + "/start")
        assert started.status_code == 200, started.text
        assert worker.renderer_diagnostics["selected"] == "parallel", worker.renderer_diagnostics
        compilation, _ = worker._candidate
        owners = {channel: p for p in compilation.programs for channel in parse_bindings(p.csd)}
        assert owners[1] != owners[2]
        assert not parse_bindings(owners[3].csd)[3][1]
        assert owners[1].csd.count("ftgen 0, 0, 0, -1") == 1
        assert owners[2].csd.count("ftgen 0, 0, 0, -1") == 2
        parallel = capture()
        assert client.post(url + "/stop").status_code == 200
        assert not settings.admission.leases and not worker._coordinator.process_ids

        # The shared long sample fits once, but the second process needs its own copy.
        unique_bytes = sum((s["playback"]["frameCount"] + 2) * s["playback"]["channels"] * 8
                           for s in assets.values())
        monkeypatch.setattr("backend.app.engine.session_parallel_renderer.MAX_SAMPLE_TABLE_BYTES", unique_bytes)
        started = client.post(url + "/start")
        assert started.status_code == 200, started.text
        diagnostics = worker.renderer_diagnostics
        assert diagnostics["selected"] == "single" and diagnostics["fallback_reason"] == "sample_table_capacity_exceeded"
        assert not worker._coordinator.process_ids
        np.testing.assert_allclose(capture(), parallel, rtol=1e-5, atol=1e-7)
        assert client.delete(url).status_code == 204
        assert not settings.admission.leases


@pytest.mark.parametrize("disconnect", [False, True])
def test_sample_upload_waiter_finishes_on_decode_or_disconnect(monkeypatch, disconnect):
    from threading import Event
    from types import SimpleNamespace
    from backend.app.api import assets

    listening = Event()
    attempts = []
    paths = []

    class Upload:
        async def stream(self):
            yield b"sample"

        async def receive(self):
            attempts.append(True)
            listening.set()
            if not disconnect and len(attempts) == 1:
                try:
                    await asyncio.Event().wait()
                except asyncio.CancelledError:
                    # A receive inside a cancellation scope can resolve without a disconnect.
                    return {}
            return {"type": "http.disconnect"}

        async def is_disconnected(self):
            return (await self.receive()).get("type") == "http.disconnect"

    def decode(path, name, store, *, canceled, **kwargs):
        assert listening.wait(timeout=2)
        assert path.read_bytes() == b"sample"
        paths.append(path)
        if disconnect:
            assert canceled.wait(timeout=2)
            raise ValueError("Upload canceled")
        return "decoded"

    monkeypatch.setattr(assets, "decode_sample", decode)
    container = SimpleNamespace(gen_asset_service=SimpleNamespace(max_audio_asset_bytes=64))
    upload = assets.upload_sample(Upload(), "test.wav", container)
    if disconnect:
        with pytest.raises(assets.HTTPException) as error:
            asyncio.run(asyncio.wait_for(upload, timeout=5))
        assert error.value.status_code == 400
    else:
        assert asyncio.run(asyncio.wait_for(upload, timeout=5)) == "decoded"
    assert len(attempts) == 1
    assert len(paths) == 1 and not paths[0].exists()


def test_sample_opcode_and_audio_upload_validation(tmp_path):
    from backend.tests.test_sample_player import SAMPLES

    with _client(tmp_path) as client:
        opcode = next(item for item in client.get("/api/opcodes").json() if item["name"] == "sample_player")
        assert opcode["documentation_url"] == "https://csound.com/docs/manual/loscil3.html"
        assert not opcode["inputs"] and [p["id"] for p in opcode["outputs"]] == ["aleft", "aright"]
        for name in ("corrupt.wav", "surround.wav"):
            assert client.post("/api/assets/samples", content=(SAMPLES / name).read_bytes()).status_code == 400
        assert not list(client.app.state.container.gen_asset_service.audio_dir.iterdir())


@pytest.mark.parametrize("filename", ["stereo.mp3", "stereo.m4a", "mono-alac.m4a"])
def test_sample_map_persistence_native_commit_and_active_reachability(tmp_path, filename):
    from backend.app.services.gen_asset_references import garbage_collect_audio_assets
    from backend.tests.test_sample_player import SAMPLES

    source_store = tmp_path / "source"
    destination_store = tmp_path / "destination"
    with _client(source_store) as client:
        payload, upload = _sample_player_api_payload(client, filename)
        exported = payload["performanceExport"]
        config = exported["performance"]["config"]
        stored = client.post("/api/performances", json=exported["performance"])
        assert stored.status_code == 201, stored.text
        identity = stored.json()["id"]
        recovered = {"version": 9, "sequencerInstruments": config["instruments"], "sampleAssets": config["sampleAssets"]}
        assert client.put("/api/app-state", json={"state": recovered}).status_code == 200
        assert client.get("/api/app-state").json()["state"]["sampleAssets"] == config["sampleAssets"]
        assert client.get(f"/api/performances/{identity}").json()["config"]["sampleAssets"] == config["sampleAssets"]
        invalid = json.loads(json.dumps(config))
        invalid["instruments"][0]["sampleMap"]["entries"].append({"note": 60, "assetId": upload["asset_id"]})
        assert client.put(f"/api/performances/{identity}", json={"config": invalid}).status_code == 422
        response = client.post("/api/bundles/export/performance", json=exported)
        assert response.status_code == 200, response.text
        assert response.headers["X-Orchestron-Export-Format"] == "zip"
        bundle = response.content
        manifest = upload["asset"]
        with zipfile.ZipFile(BytesIO(bundle)) as archive:
            assert archive.read(f"audio/{manifest['source']['stored_name']}") == (SAMPLES / filename).read_bytes()
            assert len(archive.namelist()) == 3
    with _client(destination_store, gen_audio_asset_gc_min_age_seconds=0) as client:
        store = client.app.state.container.gen_asset_service
        for tamper in ("missing", "wrong-digest"):
            modified = BytesIO()
            with zipfile.ZipFile(BytesIO(bundle)) as archive, zipfile.ZipFile(modified, "w") as new_archive:
                for member in archive.namelist():
                    content = archive.read(member)
                    if member == f"audio/{manifest['playback']['stored_name']}":
                        if tamper == "missing":
                            continue
                        content = content[:-1] + bytes([content[-1] ^ 1])
                    new_archive.writestr(member, content)
            refused = client.post("/api/bundles/import/expand?preview=true", content=modified.getvalue())
            assert refused.status_code == 400
            assert not list(store.audio_dir.iterdir())
        preview = client.post("/api/bundles/import/expand?preview=true", content=bundle)
        assert preview.status_code == 200, preview.text
        assert not list(store.audio_dir.iterdir())
        source = config["instruments"][0]["patchId"]
        patch_only = {"patches": [{"type": "create", "id": "patch-only", "sourcePatchId": source, "name": "Patch only"}]}
        imported = client.post("/api/bundles/import/commit", files={"bundle": ("kit.zip", bundle)},
                               data={"plan": json.dumps(patch_only)})
        assert imported.status_code == 200, imported.text
        assert not list(store.audio_dir.iterdir())
        binding = {**config["instruments"][0], "patchId": "new-sampler"}
        remapped = {**exported["performance"], "config": {**config, "instruments": [binding]}}
        plan = {"patches": [{"type": "create", "id": "new-sampler", "sourcePatchId": source, "name": "Imported kit"}],
                "performance": {"type": "create", "payload": remapped}}
        conflict = {**plan, "patches": patch_only["patches"]}
        refused = client.post("/api/bundles/import/commit", files={"bundle": ("kit.zip", bundle)},
                              data={"plan": json.dumps(conflict)})
        assert refused.status_code == 409, refused.text
        assert not list(store.audio_dir.iterdir())
        commit = client.post("/api/bundles/import/commit", files={"bundle": ("kit.zip", bundle)},
                             data={"plan": json.dumps(plan)})
        assert commit.status_code == 200, commit.text
        assert commit.json()["performance"]["config"]["instruments"][0] == binding
        session = client.post("/api/sessions", json={"instruments": [{"id": binding["id"], "patch_id": binding["patchId"],
                            "sample_map": binding["sampleMap"], "midi_channel": 1}], "sample_assets": config["sampleAssets"]})
        assert session.status_code in (200, 201), session.text
        session_id = session.json()["session_id"]
        assert client.delete(f"/api/performances/{commit.json()['performance']['id']}").status_code == 204
        container = client.app.state.container
        garbage_collect_audio_assets(container=container)
        assert len(list(container.gen_asset_service.audio_dir.iterdir())) == 2
        assert client.delete(f"/api/sessions/{session_id}").status_code == 204
        garbage_collect_audio_assets(container=container)
        assert len(list(container.gen_asset_service.audio_dir.iterdir())) == 2


def test_sample_import_checks_capacity_for_the_selected_plan(tmp_path):
    with _client(tmp_path / "source") as client:
        exported = _sample_player_api_payload(client)[0]["performanceExport"]
        bundle = client.post("/api/bundles/export/performance", json=exported).content

    source_id = exported["performance"]["config"]["instruments"][0]["patchId"]
    patch = {"type": "create", "id": source_id, "sourcePatchId": source_id, "name": "Sampler"}
    with _client(tmp_path / "destination", gen_audio_assets_max_count=2, gen_audio_asset_gc_min_age_seconds=0) as client:
        store = client.app.state.container.gen_asset_service
        abandoned = client.post("/api/assets/gen-audio", headers={"X-File-Name": "abandoned.wav"}, content=b"unused audio")
        assert abandoned.status_code == 201
        abandoned_path = store.resolve_audio_path(abandoned.json()["stored_name"])
        preview = client.post("/api/bundles/import/expand?preview=true", content=bundle)
        assert preview.status_code == 200, preview.text
        patch_only = client.post("/api/bundles/import/commit", files={"bundle": ("kit.zip", bundle)},
                                 data={"plan": json.dumps({"patches": [patch]})})
        assert patch_only.status_code == 200, patch_only.text
        assert list(store.audio_dir.iterdir()) == [abandoned_path]

        plan = {"patches": [], "performance": {"type": "create", "payload": exported["performance"]}}
        complete = client.post("/api/bundles/import/commit", files={"bundle": ("kit.zip", bundle)},
                               data={"plan": json.dumps(plan)})
        assert complete.status_code == 413, complete.text
        assert abandoned_path.read_bytes() == b"unused audio"
        assert list(store.audio_dir.iterdir()) == [abandoned_path]
        abandoned_path.rename(tmp_path / "archived.wav")
        complete = client.post("/api/bundles/import/commit", files={"bundle": ("kit.zip", bundle)},
                               data={"plan": json.dumps(plan)})
        assert complete.status_code == 200, complete.text
        assert len(list(store.audio_dir.iterdir())) == 2


@pytest.mark.parametrize("force_cancel", [False, True], ids=["short-gate", "overlap-and-cancel"])
@pytest.mark.parametrize("subfolder", [True, False], ids=["subfolder", "beside-csd"])
def test_sample_csd_modes_render_identically_after_relocation(tmp_path, monkeypatch, force_cancel, subfolder):
    import shutil
    import subprocess
    import numpy as np
    from backend.app.services.sample_asset_service import _wav_format

    csound = shutil.which("csound")
    if not csound:
        pytest.skip("Csound command is required for standalone export render tests.")
    if force_cancel:
        from backend.app.services.performance_export_service import CapturedMidiEvent

        def capture(self, *, sample_cancels, **kwargs):
            sample_cancels.append((2_400, 4, frozenset(("lane:drumrow:kit:first",))))
            return [
                CapturedMidiEvent(0, bytes((0x90, 60, 64)), 1, "lane:drumrow:kit:first"),
                CapturedMidiEvent(0, bytes((0x90, 60, 32)), 2, "lane:independent"),
                CapturedMidiEvent(.02, bytes((0x80, 60, 0)), 3, "lane:drumrow:kit:first"),
            ]

        monkeypatch.setattr(PerformanceExportService, "_capture_offline_midi_events", capture)
    with _client(tmp_path / "service") as client:
        request, upload = _sample_player_api_payload(client, "long.wav")
        unused = client.post("/api/assets/samples", content=(Path(__file__).parent / "fixtures/sample_player/stereo.mp3").read_bytes()).json()
        config = request["performanceExport"]["performance"]["config"]
        config["instruments"].append({**config["instruments"][0], "id": "unused", "midiChannel": 2,
                                      "sampleMap": {"version": 1, "entries": [{"note": 60, "assetId": unused["asset_id"]}]}})
        config["sampleAssets"][unused["asset_id"]] = unused["asset"]
        request["sequencerConfig"]["tracks"][0]["gate_ratio"] = 0.16
        request["samplesInSubfolder"] = subfolder
        results = []
        for mode in ("midiFile", "score"):
            response = client.post("/api/bundles/export/performance-csd", json={**request, "eventSource": mode})
            assert response.status_code == 200, response.text
            folder = tmp_path / f"relocated-{mode}"
            with zipfile.ZipFile(BytesIO(response.content)) as package:
                packaged = [member for member in package.namelist() if Path(member).name.startswith("soundin.")]
                prefix = "assets/" if subfolder else ""
                assert packaged == [f"Offline_Export/{prefix}soundin.1000"]
                readme = package.read("Offline_Export/README.txt").decode()
                assert ("assets/" in readme) == subfolder
                path = client.app.state.container.gen_asset_service.resolve_audio_path(upload["asset"]["playback"]["stored_name"])
                assert package.read(packaged[0]) == path.read_bytes()
                package.extractall(folder)
            csd = next(folder.rglob("*.csd"))
            assert str(tmp_path) not in csd.read_text()
            process = subprocess.run([csound, csd.name], cwd=csd.parent, capture_output=True, timeout=30)
            assert process.returncode == 0, process.stderr.decode(errors="replace")
            wave_file = next(csd.parent.glob("*.wav"))
            _, channels, rate, _, _, offset, size = _wav_format(wave_file)
            signal = np.frombuffer(wave_file.read_bytes(), dtype="<f4", offset=offset, count=size // 4).reshape(-1, channels)
            assert rate == 48000 and len(signal) == 12 * rate
            if force_cancel:
                # At .1 s the forced fade has completed and only the quieter
                # voice remains; the 220 Hz source repeats every tenth second.
                early_peak = np.max(np.abs(signal[256:1200]))
                after_peak = np.max(np.abs(signal[4800 + 256:4800 + 1200]))
                assert after_peak == pytest.approx(early_peak / 3, abs=1e-5)
                assert np.max(np.abs(signal[9 * rate:10 * rate])) > .05
            else:
                assert np.max(np.abs(signal[9 * rate:10 * rate])) > .1
            assert not np.any(signal[10 * rate:])
            results.append(signal)
        np.testing.assert_array_equal(*results)


def test_fm6_opcode_catalog_and_invalid_custom_voice(tmp_path):
    from backend.tests.csound_test_support import load_patch_fixture

    with _client(tmp_path) as client:
        spec = next(item for item in client.get('/api/opcodes').json() if item['name'] == 'fm6_voice')
        assert spec['category'] == 'fm'
        assert spec['documentation_url'] == 'https://csound.com/docs/manual/opcode.html'
        assert (Path(__file__).resolve().parents[1] / 'app/static/icons' / Path(spec['icon']).name).is_file()
        assert [p['id'] for p in spec['outputs']] == ['aout']
        inputs = {p['id']: p for p in spec['inputs']}
        assert inputs['kfreq']['signal_type'] == 'k'
        assert inputs['ipreset']['signal_type'] == 'i' and inputs['ipreset']['default'] == 0
        assert inputs['ifeedback']['default'] == -1
        assert len(inputs) == 10
        assert 'six' in spec['documentation_markdown'].lower()
        payload = load_patch_fixture('almost_dx7').model_dump(mode='json', exclude={'id', 'created_at', 'updated_at'})
        next(n for n in payload['graph']['nodes'] if n['opcode'] == 'fm6_voice')['params']['op6_attack'] = 0
        rejected = client.post('/api/patches', json=payload)
        assert rejected.status_code == 422 and 'op6_attack' in rejected.text


def test_fm6_editable_values_only_in_running_draft_audition(tmp_path):
    from backend.tests.csound_test_support import load_patch_fixture

    patch = load_patch_fixture("almost_dx7")
    with _client(tmp_path) as client:
        session = {"instruments": [{"id": "fm", "patch_id": patch.id, "midi_channel": 1}]}
        response = client.post("/api/sessions/preview", json={"session": session, "patches": [patch.model_dump(mode="json", by_alias=True)]})
        assert response.status_code == 201, response.text
        base = "/api/sessions/" + response.json()["session_id"]
        edit = base + "/instruments/fm/fm6-preview"
        values = {"node_id": "fm6", "values": {"algorithm": 4, "op3_ratio": 1.414, "weight_6_5": .45}}
        assert client.patch(edit, json=values).status_code == 409
        compiled = client.post(base + "/compile")
        assert compiled.status_code == 200, compiled.text
        fields = compiled.json()["manifest"]["fm6Preview"]["fm"]["fm6"]
        assert "op3_ratio" in fields and "ipreset" not in fields
        assert fields["weight_6_5"] == 1
        assert client.post(base + "/start").status_code == 200
        assert client.patch(edit, json={**values, "values": fields | values["values"]}).status_code == 204
        for invalid in [{"op3_ratio": 0}, {"algorithm": 2.5}, {"op6_enabled": .5}, {"weight_6_5": 1.2}, {"ipreset": 0}, {"typo": 1}]:
            assert client.patch(edit, json={**values, "values": invalid}).status_code == 422
        assert client.patch(edit, json={**values, "node_id": "other"}).status_code == 404
        assert client.get("/api/patches/" + patch.id).status_code == 404


@pytest.mark.parametrize('event_source', ['midiFile', 'score'])
def test_fm6_native_roundtrip_and_csd_preserve_preset_and_custom_voice(tmp_path, event_source):
    from backend.app.models.export import ExportedPatchDefinition
    from backend.app.models.fm6 import fm6_voice, packed_voice
    from backend.tests.csound_test_support import load_patch_fixture

    patch = load_patch_fixture('almost_dx7')
    fm6 = next(n for n in patch.graph.nodes if n.id == 'fm6')
    fm6.params.update({'algorithm': 6, 'op3_ratio': 1.414, 'feedback': 37, 'weight_5_2': .372})
    bundle = ExportedPatchDefinition(sourcePatchId=patch.id, **patch.model_dump(exclude={'id'})).model_dump(mode='json', by_alias=True)
    values = {'fm6_preset': 32, 'fm6_brightness': 68, 'fm6_release': 2}
    config = dict(version=22, instruments=[dict(id='fm', patchId=patch.id, midiChannel=1, performanceControllerValues=values)],
                  audioGraph=dict(masterId='$master', routes=[dict(id=side, sourceId='fm', sourcePort=side, targetId='$master', targetPort=side) for side in ('left', 'right')]))
    payload = _performance_csd_export_payload()
    payload['eventSource'] = event_source
    performance = payload['performanceExport']
    performance['patch_definitions'] = [bundle]
    performance['performance']['config'] = config
    with _client(tmp_path) as client:
        exported = client.post('/api/bundles/export/patch', json=bundle)
        assert exported.status_code == 200, exported.text
        plan = {'patches': [{'id': patch.id, 'sourcePatchId': patch.id, 'type': 'create', 'name': patch.name}]}
        imported = client.post('/api/bundles/import/commit', files={'bundle': ('almost_dx7.orch.instrument.json', exported.content)}, data={'plan': json.dumps(plan)})
        assert imported.status_code == 200, imported.text
        restored = client.get('/api/patches/' + patch.id).json()
        assert restored['graph'] == bundle['graph']
        controller = next(c for c in restored['performance_controllers'] if c['node_id'] == 'fm6_preset')
        assert controller['controller_type'] == 'integer' and controller['update_mode'] == 'init'
        assert controller['min'] == 1 and controller['max'] == 32
        session = client.post('/api/sessions', json={'instruments': [dict(id='fm', patch_id=patch.id, midi_channel=1, performance_controller_values=values)]})
        assert session.status_code == 201, session.text
        compiled = client.post(f"/api/sessions/{session.json()['session_id']}/compile")
        assert compiled.status_code == 200, compiled.text
        assert compiled.json()['manifest']['performanceControllers']['fm']['fm6_preset']['value'] == 32
        assert compiled.json()['orc'].count('opcode vcs_fm6_voice,') == 1
        native = client.post('/api/bundles/export/performance', json=performance)
        assert native.status_code == 200, native.text
        expanded = client.post('/api/bundles/import/expand?preview=true', content=native.content, headers={'X-File-Name': 'fm6.orch.performance.json'})
        assert expanded.status_code == 200, expanded.text
        assert expanded.json()['performance']['config']['instruments'][0]['performanceControllerValues'] == values
        exported = client.post('/api/bundles/export/performance-csd', json=payload)
        assert exported.status_code == 200, exported.text
        with zipfile.ZipFile(BytesIO(exported.content)) as archive:
            csd = archive.read('Offline_Export/Offline_Export.csd').decode()
            voice = archive.read('Offline_Export/assets/vcs_fm6_voice.udo').decode()
        assert 'ksmps = 1' in csd and csd.count('#include "assets/vcs_fm6_voice.udo"') == 1
        assert 'aOutput = kSum * iGain' in voice
        assert f'fillarray {packed_voice(fm6_voice(fm6.params))}' in csd


def test_live_physical_pad_preview_has_a_separate_slot_at_clip_capacity(tmp_path):
    from backend.tests.test_clip_arrangement import capacity_audition_config

    config = capacity_audition_config()
    track = config["tracks"][0]
    track["live_preview_pad"] = 513
    track["pads"].append({"pad_index": 513, "length_beats": 1, "steps": [83, None, None, None]})
    with _client(tmp_path) as client:
        session = _create_running_session(client, patch_name="Live pad preview")
        base = f"/api/sessions/{session}/sequencer"
        response = client.put(base + "/config", json=config)
        assert response.status_code == 200, response.text
        command = {"track_ids": ["lead"], "gesture_id": "speaker"}
        response = client.post(base + "/audition", json={**command, "action": "preview_start", "revision": 1, "sequence": [513]})
        assert response.status_code == 200, response.text
        assert response.json()["tracks"][0]["active_pad"] == 513
        response = client.post(base + "/audition", json={**command, "action": "preview_end", "revision": 2})
        assert response.status_code == 200 and not response.json()["auditions"]
        track["live_preview_pad"] = 512
        assert client.put(base + "/config", json=config).status_code == 422


def test_physical_pattern_workspace_slot_is_session_only(tmp_path):
    pad = {"pad_index": 8, "length_beats": 1, "steps": [72]}
    schedule = {"end": 20160, "cycle_ticks": 20160, "clips": [
        {"id": "take", "start": 0, "length": 20160, "content": [{"pad": 8, "length": 20160}]}]}
    track = {"track_id": "lead", "pads": [{"pad_index": 0, "steps": [60]}, pad]}
    with _client(tmp_path) as client:
        session = _create_running_session(client, patch_name="Pattern generator audition")
        base = f"/api/sessions/{session}/sequencer"
        assert client.put(base + "/config", json={"tracks": [track]}).status_code == 422
        track["audition_schedule"] = schedule
        response = client.put(base + "/config", json={"tracks": [track]})
        assert response.status_code == 200, response.text
        command = {"action": "workspace_start", "sequence": [8], "clip_context": True,
                   "track_ids": ["lead"], "gesture_id": "generator", "revision": 1}
        assert client.post(base + "/audition", json={**command, "clip_context": False}).status_code == 422
        response = client.post(base + "/audition", json=command)
        assert response.status_code == 200, response.text
        assert response.json()["auditions"]["lead"]["workspace_sequence"] == [8]
        assert client.post(base + "/audition", json={**command, "clip_context": False}).status_code == 422
        response = client.post(base + "/audition", json={**command, "action": "workspace_end", "revision": 2})
        assert response.status_code == 200
        assert not response.json()["auditions"]


def test_routing_validation_identifies_missing_stereo_channel(tmp_path: Path) -> None:
    with _client(tmp_path) as client:
        patch = client.post("/api/patches", json=_audio_outlet_only_source_patch_payload()).json()
        response = client.post("/api/sessions/validate-instruments", json={
            "instruments": [{"id": "lead", "patch_id": patch["id"], "midi_channel": 1}],
            "audio_graph": {"masterId": "$master", "routes": [
                {"id": "left", "sourceId": "lead", "sourcePort": "left", "targetId": "$master", "targetPort": "left"},
            ]},
        })
        assert response.status_code == 200, response.text
        warnings = [d for d in response.json()["diagnostics"] if d["code"] == "incomplete_stereo"]
        assert {(d["instanceId"], d["direction"], tuple(d["ports"])) for d in warnings} == {
            ("lead", "output", ("right",)), ("$master", "input", ("right",)),
        }


def test_joined_and_split_clip_windows_round_trip_and_validate_before_replacing_performance(tmp_path):
    from copy import deepcopy
    config = _clip_score_config()
    config["version"] = 28
    model = config["sequencer"]["clipArrangement"]
    model["version"] = 5
    clips = model["lanes"][0]["clips"]
    clips[0].update(continuityId="original", windowGroupId="merged")
    clips.append({**clips[0], "id": "right", "start": 20160, "offset": 20160,
                  "children": [{"id": "right-use", "definitionId": "clip-pattern"}]})
    with _client(tmp_path) as client:
        response = client.post("/api/performances", json={"name": "Cut", "config": config})
        assert response.status_code == 201, response.text
        url = f'/api/performances/{response.json()["id"]}'
        assert client.get(url).json()["config"] == config
        for key, value in (("windowGroupId", {}), ("continuityId", "")):
            bad = deepcopy(config)
            bad["sequencer"]["clipArrangement"]["lanes"][0]["clips"][1][key] = value
            assert client.put(url, json={"config": bad}).status_code == 422
        assert client.put(url, json={"config": {**config, "version": 27}}).status_code == 422
        assert client.get(url).json()["config"] == config


def test_dx7_opcode_import_and_save(tmp_path: Path) -> None:
    from base64 import b64decode

    from backend.tests.csound_test_support import load_patch_fixture
    from backend.tests.test_dx7 import bank
    from backend.app.models.dx7 import INIT_VOICE, read_sysex

    with _client(tmp_path) as client:
        spec = client.get("/api/opcodes/fm_dx7").json()
        assert [p["id"] for p in spec["inputs"]] == ["ikey", "ivelocity", "kbend", "igain", "imaxrelease"]
        port = spec["inputs"][-1]
        assert (port["signal_type"], port["required"], port["default"]) == ("i", False, 0)
        assert spec["documentation_url"].endswith("/opcode.html")
        path = "/api/opcodes/fm_dx7/voices"
        dump = (Path(__file__).parent / "fixtures/dx7/tine_keys.syx").read_bytes()
        [entry] = client.post(path, content=dump).json()
        assert entry["name"] == "Tine Keys" and entry["algorithm"] == 5
        extended = bytearray(INIT_VOICE)
        extended[4 * 21 + 8] = 127  # OP2 breakpoint in program 23 of VRC-108A.
        horns = bytearray(INIT_VOICE)
        horns[145:] = b"HORNS     "
        horns[21 + 7] = 127  # ROM4A program 8, OP5 envelope level 4.
        programs = [INIT_VOICE] * 31 + read_sysex(dump)
        grand = bytearray(INIT_VOICE)
        grand[0] = 127  # ROM3B program 2, OP6 rate 1.
        effect = bytearray(INIT_VOICE)
        effect[130] = 127  # Program 5 of 5.syx, pitch envelope level 1.
        timpani = bytearray(INIT_VOICE)
        timpani[4 * 21 + 6] = 127  # ROM3A program 20, OP2 level 3.
        programs[1] = grand
        programs[4] = effect
        programs[19] = timpani
        programs[7] = horns
        programs[22] = extended
        imported = client.post(path, content=bank(programs))
        assert imported.status_code == 200, imported.text
        entries = imported.json()
        assert [b64decode(program["voice"]) for program in entries] == programs
        assert entries[7]["name"] == "HORNS"
        assert entries[31] == entry
        timpani[4 * 21 + 16] = 100
        invalid = client.post(path, content=bank(programs))
        assert invalid.status_code == 422
        assert invalid.json()["detail"] == "DX7 voice 20: OP2 output level is 100, maximum 99."
        assert client.post(path, content=dump[:-1]).status_code == 422
        assert client.post(path, content=bytes(4105)).status_code == 413
        payload = load_patch_fixture("dx7").model_dump(mode="json", exclude={"id", "created_at", "updated_at"})
        node = next(n for n in payload["graph"]["nodes"] if n["opcode"] == "fm_dx7")
        node["params"]["voice"] = entries[7]["voice"]
        node["params"]["custom_voice"] = entries[22]["voice"]
        node["params"]["imaxrelease"] = 5.25
        saved = client.post("/api/patches", json=payload)
        assert saved.status_code in (200, 201), saved.text
        stored = client.get("/api/patches/" + saved.json()["id"]).json()["graph"]["nodes"]
        assert next(n for n in stored if n["opcode"] == "fm_dx7")["params"] == node["params"]
        for invalid in (-1, 0.5, "121", True):
            node["params"]["imaxrelease"] = invalid
            assert client.post("/api/patches", json=payload).status_code == 422
        node["params"]["imaxrelease"] = 0
        node["params"]["custom_voice"] = "broken"
        assert client.post("/api/patches", json=payload).status_code == 422


def test_dx7_opcode_preview_applies_hardware_carrier_gain_per_algorithm(tmp_path):
    import numpy as np

    from backend.app.models.session import CompileResponse
    from backend.app.services.compiler_fm6 import preview_channel
    from backend.tests.csound_test_support import load_patch_fixture
    from backend.tests.guitar_audio_support import note_events, render

    patch = load_patch_fixture("dx7")  # Only OP1 has a nonzero output level.
    routes = [dict(id=side, sourceId="keys", sourcePort=side, targetId="$master", targetPort=side)
              for side in ("left", "right")]
    session = {"instruments": [{"id": "keys", "patch_id": patch.id, "midi_channel": 1}],
               "audio_graph": {"masterId": "$master", "routes": routes}}
    with _client(tmp_path) as client:
        preview = client.post("/api/sessions/preview", json={"session": session, "patches": [patch.model_dump(mode="json")]})
        assert preview.status_code == 201, preview.text
        compiled = client.post(f"/api/sessions/{preview.json()['session_id']}/compile")
        assert compiled.status_code == 200, compiled.text
        artifact = CompileResponse.model_validate(compiled.json())

    assert 'prealloc "vcs_dx7_voice", 16, 1' in artifact.orc
    assert 'prealloc "vcs_dx7_fb3", 16, 1' in artifact.orc
    # One representative routing for each of the six COM ROM entries.
    algorithms = [16, 1, 5, 21, 31, 32]
    starts = [.064 + index * .256 for index in range(len(algorithms))]
    channel = preview_channel("keys", "dx7", "dx7_134")
    updates = [(start - .032, channel, algorithm - 1) for start, algorithm in zip(starts, algorithms, strict=True)]
    notes = note_events([(start, 60, 96, .16) for start in starts])
    audio, _ = render(artifact, [], notes, starts[-1] + .2, mode="host", controller_updates=updates)
    levels = []
    for start in starts:
        offset = round(start * 48000)
        levels.append(np.mean(audio[offset + 3072:offset + 6144, 0] ** 2))
    measured_db = 10 * np.log10(np.array(levels) / levels[0])
    expected_db = -20 * np.log10(2) * np.array([0, 1, 1.625, 2, 2.375, 2.625])
    np.testing.assert_allclose(measured_db, expected_db, atol=.03)


def test_dx7_factory_preset_preview_renders_smooth_edges_without_voice_edits(tmp_path):
    from backend.app.models.session import CompileResponse
    from backend.tests.csound_test_support import load_patch_fixture
    from backend.tests.guitar_audio_support import note_events, render

    patch = load_patch_fixture("dx7")
    routes = [dict(id=side, sourceId="lead", sourcePort=side, targetId="$master", targetPort=side)
              for side in ("left", "right")]
    session = {"instruments": [{"id": "lead", "patch_id": patch.id, "midi_channel": 1,
                                "performance_controller_values": {"__dx7_program": 30}}],
               "audio_graph": {"masterId": "$master", "routes": routes}}
    with _client(tmp_path) as client:
        created = client.post("/api/sessions/preview", json={"session": session, "patches": [patch.model_dump(mode="json")]})
        assert created.status_code == 201, created.text
        compiled = client.post(f"/api/sessions/{created.json()['session_id']}/compile")
        assert compiled.status_code == 200, compiled.text
        artifact = CompileResponse.model_validate(compiled.json())
    audio, _ = render(artifact, [], note_events([(.032, 60, 108, .16)]), .23, mode="host")
    channel = abs(audio[:, 0])
    start, release = 1536, 9216
    peak = channel[start:release].max()
    assert peak > .001
    assert channel[start:start + 48].max() < .16 * peak
    assert channel[release + 240:release + 384].max() > .05 * peak


def test_dx7_audition_accepts_full_voice_and_checks_native_ranges(tmp_path):
    from backend.tests.csound_test_support import load_patch_fixture

    patch = load_patch_fixture("dx7")
    with _client(tmp_path) as client:
        session = {"instruments": [{"id": "preview", "patch_id": patch.id, "midi_channel": 1}]}
        created = client.post("/api/sessions/preview", json={"session": session, "patches": [patch.model_dump(mode="json")]})
        base = "/api/sessions/" + created.json()["session_id"]
        compiled = client.post(base + "/compile")
        assert compiled.status_code == 200, compiled.text
        initial = compiled.json()["manifest"]["fm6Preview"]["preview"]["dx7"]
        assert len(initial) == 145 and initial["dx7_134"] == 31
        url = base + "/instruments/preview/fm6-preview"
        edited = {"node_id": "dx7", "values": initial | {"dx7_134": 3, "dx7_0": 7}}
        assert client.patch(url, json=edited).status_code == 409
        assert client.post(base + "/start").status_code == 200
        assert client.patch(url, json=edited).status_code == 204
        for invalid in ({"dx7_134": 32}, {"dx7_0": 12.5}, {"dx7_140": -1}, {"dx7_145": 0}):
            assert client.patch(url, json={"node_id": "dx7", "values": invalid}).status_code == 422
        assert client.patch(url, json={"node_id": "dx7", "values": initial}).status_code == 204


def test_dx7_cartridges_save_recover_and_validate(tmp_path):
    from base64 import b64encode
    from backend.tests.csound_test_support import load_patch_fixture
    from backend.tests.test_dx7 import FIXTURES, bank, read_sysex
    single = (FIXTURES / "tine_keys.syx").read_bytes()
    voice = bytearray(read_sysex(single)[0])
    voice[0] = voice[4 * 21 + 6] = 127
    dump = bank([voice] * 32)
    entry = {"name": "keys.syx", "data": b64encode(dump).decode()}
    row = {"id": "keys", "patchId": "patch-1", "midiChannel": 1, "dx7Banks": {"16": entry}}
    exported = _performance_csd_export_payload()["performanceExport"]
    exported["patch_definitions"][0]["graph"] = load_patch_fixture("dx7").graph.model_dump(mode="json")
    config = exported["performance"]["config"]
    config.update(version=29, instruments=[row])
    with _client(tmp_path) as client:
        saved = client.post("/api/performances", json=exported["performance"])
        assert saved.status_code == 201, saved.text
        url = "/api/performances/" + saved.json()["id"]
        assert client.get(url).json()["config"]["instruments"] == [row]
        state = {"version": 11, "sequencerInstruments": [row]}
        assert client.put("/api/app-state", json={"state": state}).status_code == 200
        from backend.app.services.gen_asset_references import garbage_collect_audio_assets
        garbage_collect_audio_assets(container=client.app.state.container)
        assert client.get(url).json()["config"]["instruments"] == [row]
        assert client.get("/api/app-state").json()["state"]["sequencerInstruments"] == [row]
        native = client.post("/api/bundles/export/performance", json=exported)
        assert native.status_code == 200 and native.json()["performance"]["config"]["instruments"] == [row]
        for slot, raw in [("0", dump), ("17", dump), ("1", single), ("1", dump[:-2] + bytes([dump[-2] ^ 1, 247]))]:
            row["dx7Banks"] = {slot: {**entry, "data": b64encode(raw).decode()}}
            assert client.put(url, json={"config": config}).status_code == 422
        assert client.get(url).json()["config"]["instruments"][0]["dx7Banks"] == {"16": entry}


@pytest.mark.parametrize(("cpus", "dx7_owners", "workers"), [(12, 5, 7), (5, 3, 4)])
def test_auto_compile_spreads_independent_dx7_assignments(tmp_path, monkeypatch, cpus, dx7_owners, workers):
    from dataclasses import replace
    from backend.app.engine.render_capacity import MIB, RenderAdmission, RenderCapacity
    from backend.app.models.patch import NodeInstance
    from backend.tests.csound_test_support import load_patch_fixture

    with _client(tmp_path) as client:
        monkeypatch.setenv("VISUALCSOUND_FORCE_MOCK_ENGINE", "false")
        service = client.app.state.container.session_service
        options = service._render_release.options
        admission = RenderAdmission(lambda: RenderCapacity(cpus, True, 4096 * MIB, 64 * MIB))
        monkeypatch.setattr(service._render_release, "options",
                            lambda *a, **kw: replace(options(*a, **kw), admission=admission))
        patches = {}
        for name in ("dx7", "analog_drumkit"):
            patch = load_patch_fixture(name)
            if name == "dx7":
                patch.graph.nodes.append(NodeInstance(id="polyphony", opcode="maxalloc", params={"icount": 16}))
            saved = client.post("/api/patches", json={"name": patch.name, "graph": patch.graph.model_dump(mode="json")})
            assert saved.status_code == 201, saved.text
            patches[name] = saved.json()["id"]
        rack = [{"id": f"keys-{i}", "patch_id": patches["dx7"], "midi_channel": i,
                 "performance_controller_values": {"__dx7_program": program}}
                for i, program in enumerate((7, 0, 20, 7, 0), 1)]
        rack.append({"id": "kit", "patch_id": patches["analog_drumkit"], "midi_channel": 6})
        routes = [{"id": row["id"] + side, "sourceId": row["id"], "sourcePort": side,
                   "targetId": "$master", "targetPort": side}
                  for row in rack for side in ("left", "right")]
        created = client.post("/api/sessions", json={"instruments": rack, "renderer_mode": "auto",
            "audio_graph": {"masterId": "$master", "routes": routes}, "engine_config": {"ksmps": 16}})
        assert created.status_code == 201, created.text
        identity = created.json()["session_id"]
        compiled = client.post(f"/api/sessions/{identity}/compile")
        assert compiled.status_code == 200, compiled.text
        renderer = service._sessions[identity].worker
        assert renderer._candidate, renderer.renderer_diagnostics
        _, plan = renderer._candidate
        assert plan.cost_profile is None and len(plan.partitions) == workers
        assert renderer._voice_helpers == (4 if cpus == 12 else 0)
        assert workers + renderer._voice_helpers <= min(12, cpus - 1)
        assert sum(any(stage.startswith("patch:keys-") for stage in p.stages) for p in plan.partitions) == dx7_owners


@pytest.mark.parametrize(("mode", "long_trial"), [("adaptive", False), ("adaptive-voices", True)])
def test_dx7_prototype_pcm_and_clock_delivered_during_next_render(tmp_path, monkeypatch, mode, long_trial):
    from threading import Event, get_ident

    import numpy as np

    from backend.tools import benchmark_dx7_browser as browser

    rendering_second, release_second, closed = Event(), Event(), Event()
    owner_ids = []

    def render(args, result, **_):
        assert args.long_trial == long_trial and args.channel == 7
        try:
            for batch in range(3):
                owner_ids.append(get_ident())
                if batch == 1:
                    rendering_second.set()
                    assert release_second.wait(5)
                yield np.full((browser.BATCH, 2), batch + 1, dtype=np.float32)
        finally:
            owner_ids.append(get_ident())
            closed.set()

    monkeypatch.setattr(browser, "render_batches", render)
    app = browser.browser_app(tmp_path, tmp_path, tmp_path, tmp_path)
    with TestClient(app) as client:
        with client.websocket_connect(
            f"/pcm?mode={mode}&keys=4&channel=7&trace=true&long={str(long_trial).lower()}",
            headers={"Origin": "http://testserver"},
        ) as ws:
            for index in range(2):
                ws.send_json(dict(type="request_render", block_count=browser.BATCH // browser.BLOCK, request_id=index))
            try:
                assert rendering_second.wait(5)
                first = ws.receive_json()
                assert first["telemetry"]["request_id"] == 0
                assert (
                    first["telemetry"]["received_ns"] <= first["telemetry"]["start_ns"] < first["telemetry"]["ready_ns"]
                )
                assert np.all(np.frombuffer(ws.receive_bytes(), dtype=np.float32) == 1)
                ws.send_json(dict(type="clock_sync", request_id="clock", client_send_perf_ms=1))
                assert ws.receive_json()["request_id"] == "clock"
            finally:
                release_second.set()
            assert ws.receive_json()["engine_sample_start"] == browser.BATCH
            assert np.all(np.frombuffer(ws.receive_bytes(), dtype=np.float32) == 2)
        assert closed.wait(5)
        assert len(owner_ids) == 3 and len(set(owner_ids)) == 1
        assert client.post("/result").status_code == 409


def test_performance_versions_branch_and_keep_the_working_copy(tmp_path):
    with _client(tmp_path) as client:
        payload = {"name": "Song", "description": "Working copy", "config": {"instruments": []}}
        root = client.post("/api/performances/versions", json={**payload, "label": "Original"}).json()
        project = root["performance_id"]
        url = f"/api/performances/{project}"
        assert root["parent_id"] is None
        working_copy = client.get(url).json()
        assert working_copy["config"]["versionBase"]["id"] == root["id"]
        for label in ("Studio mix", "Live mix"):
            result = client.post("/api/performances/versions", json={
                **payload, "description": label, "label": label, "performance_id": project, "parent_id": root["id"]})
            assert result.status_code == 201, result.text
        versions = client.get(f"{url}/versions").json()
        assert [(v["label"], v["parent_id"]) for v in versions] == [
            ("Original", None), ("Studio mix", root["id"]), ("Live mix", root["id"])]
        assert client.post(f"{url}/versions/{versions[1]['id']}/load").json()["description"] == "Studio mix"
        assert client.get(f"{url}/versions/{root['id']}/clips").json()["sequencer"] == working_copy["config"].get("sequencer", {})
        assert client.get(url).json() == working_copy
        other = client.post("/api/performances", json=payload).json()["id"]
        assert client.get(f"/api/performances/{other}/versions/{root['id']}/clips").status_code == 404
        assert client.post(f"/api/performances/{other}/versions/{root['id']}/load").status_code == 404
        assert client.post("/api/performances/versions", json={
            **payload, "performance_id": other, "parent_id": root["id"], "label": "Wrong parent"}).status_code == 422
        assert client.put(url, json={"description": "New working copy"}).status_code == 200
        assert client.post(f"{url}/versions/{root['id']}/load").json()["description"] == "Working copy"
    with _client(tmp_path) as reopened:
        assert reopened.get(f"{url}/versions").json() == versions
        assert reopened.delete(url).status_code == 204
        assert reopened.post(f"{url}/versions/{root['id']}/load").status_code == 404


def test_project_folders_move_the_complete_history_and_scope_the_load_list(tmp_path):
    url = "/api/performances"
    with _client(tmp_path) as client:
        assert client.get(f"{url}/folders").json() == [""]
        for path in ("Live/November", "Studio"):
            assert client.post(f"{url}/folders", json={"folder": path}).status_code == 200
        assert client.get(f"{url}/folders").json() == ["", "Live", "Live/November", "Studio"]
        for path in ("../escape", "/elsewhere", "Live//nested", "a\\b", ".hidden", "Live/.."):
            assert client.post(f"{url}/folders", json={"folder": path}).status_code == 422
        (tmp_path / "projects" / "Link").symlink_to(tmp_path, target_is_directory=True)
        assert client.post(f"{url}/folders", json={"folder": "Link/escape"}).status_code == 422
        assert not (tmp_path / "escape").exists()

        payload = {"name": "Evening", "config": {}}
        other = client.post(url, json=payload).json()
        root = client.post(f"{url}/versions", json={**payload, "folder": "Studio", "label": "Original"}).json()
        project = root["performance_id"]
        for label in ("Short", "Long"):
            saved = client.post(f"{url}/versions", json={
                **payload, "performance_id": project, "parent_id": root["id"], "label": label, "description": label,
            })
            assert saved.status_code == 201, saved.text
        versions = client.get(f"{url}/{project}/versions").json()
        assert client.put(f"{url}/{project}", json={"folder": "Live/November"}).json()["folder"] == "Live/November"
        assert client.get(url, params={"folder": "Studio"}).json() == []
        assert [p["id"] for p in client.get(url, params={"folder": ""}).json()] == [other["id"]]
        assert len(client.get(url).json()) == 2
        assert client.put(f"{url}/{project}", json={"description": "Working"}).json()["folder"] == "Live/November"
        assert client.put(f"{url}/{project}", json={"folder": "Missing"}).status_code == 404
    with _client(tmp_path) as reopened:
        assert reopened.get(f"{url}/{project}").json()["folder"] == "Live/November"
        assert reopened.get(f"{url}/{project}/versions").json() == versions
        for version in versions[1:]:
            loaded = reopened.post(f"{url}/{project}/versions/{version['id']}/load").json()
            assert (loaded["description"], loaded["folder"]) == (version["label"], "Live/November")


def test_project_archive_without_checkpoints_can_be_restored_to_root(tmp_path):
    with _client(tmp_path) as client:
        created = client.post("/api/performances", json={"name": "Solo", "config": {"instruments": []}}).json()
        archive = client.get(f"/api/bundles/export/project/{created['id']}")
        assert archive.status_code == 200 and archive.headers["content-type"] == "application/zip"
        assert client.get("/api/bundles/export/project/missing").status_code == 404
        assert client.post("/api/bundles/import/project?folder=missing", content=archive.content).status_code == 404
        assert client.post("/api/bundles/import/project?folder=../x", content=archive.content).status_code == 422
        restored = client.post("/api/bundles/import/project?folder=", content=archive.content)
        assert restored.status_code == 201, restored.text
        project = restored.json()
        assert project["folder"] == "" and project["name"] == "Solo (copy)"
        assert client.get(f"/api/performances/{project['id']}/versions").json() == []


def test_rename_checkpoint_sanitizes_and_enforces_names_across_the_whole_project(tmp_path):
    import sqlite3
    from contextlib import closing
    from backend.app.storage.project_folders import FOLDER_DB

    with _client(tmp_path) as client:
        client.post("/api/performances/folders", json={"folder": "Stage"})
        save = "/api/performances/versions"
        data = {"name": "Evening", "folder": "Stage", "config": {"tempo": 120}}
        root = client.post(save, json={**data, "label": "Original"}).json()
        project = root["performance_id"]
        url = f"/api/performances/{project}"
        working = client.get(url).json()
        branch = client.post(save, json={**data, "performance_id": project, "label": "Rehearsal"}).json()
        other = client.post(save, json={**data, "label": "Café Mix"}).json()
        edit = f"{url}/versions/{branch['id']}"
        snapshot = client.post(edit + "/load").json()
        renamed = client.patch(edit, json={"label": "  Cafe\u0301\u00a0  Mix  "})
        assert renamed.status_code == 200, renamed.text
        assert renamed.json() == {**branch, "label": "Café Mix"}
        for invalid in ("", "   ", "a" * 129, "x\x00y", "x\ny", "x\u202ey", "<b>Hello</b>"):
            assert client.patch(edit, json={"label": invalid}).status_code == 422
        assert client.patch(edit, json={"label": "original"}).status_code == 409
        assert client.post(save, json={**data, "performance_id": project, "parent_id": branch["id"],
                                       "label": "  ＣＡＦÉ   mix"}).status_code == 409
        assert client.patch(f"{url}/versions/{other['id']}", json={"label": "Elsewhere"}).status_code == 404
        assert client.patch(edit, json={"label": "CAFÉ MIX"}).status_code == 200
        assert client.patch(edit, json={"label": "CAFÉ MIX"}).status_code == 200
        assert client.get(url).json() == working
        assert client.post(edit + "/load").json() == snapshot
        with closing(sqlite3.connect(tmp_path / "projects" / "Stage" / FOLDER_DB)) as disk:
            assert disk.execute("SELECT label FROM performance_versions WHERE id=?", (branch["id"],)).fetchone() == ("CAFÉ MIX",)
        archive = client.get(f"/api/bundles/export/project/{project}").content
        restored = client.post("/api/bundles/import/project?folder=", content=archive).json()
        assert [v["label"] for v in client.get(f"/api/performances/{restored['id']}/versions").json()] == ["Original", "CAFÉ MIX"]


def test_delete_version_preserves_branches_or_removes_subtree(tmp_path):
    with _client(tmp_path) as client:
        data = {"name": "Set", "config": {"tempo": 130}}
        save = "/api/performances/versions"
        root = client.post(save, json={**data, "label": "First"}).json()
        owner = root["performance_id"]
        data["performance_id"] = owner
        history = f"/api/performances/{owner}/versions"

        def branch(label, parent):
            return client.post(save, json={**data, "label": label, "parent_id": parent}).json()["id"]

        def remove(node, mode, children):
            return client.request("DELETE", f"{history}/{node}?mode={mode}", json=children)

        left = branch("Left", root["id"])
        right = branch("Right", root["id"])
        leaf = branch("Leaf", left)
        assert remove(root["id"], "subtree", [left, right]).status_code == 409
        project_url = f"/api/performances/{owner}"
        previous = client.get(project_url).json()
        result = remove(root["id"], "reroot", [left, right, leaf])
        assert result.status_code == 200
        assert result.json()["previous_updated_at"] == previous["updated_at"]
        assert result.json()["updated_at"] == client.get(project_url).json()["updated_at"]
        load = f"{history}/{left}/load"
        assert client.post(load, params={"expected_updated_at": previous["updated_at"]}).status_code == 409
        assert client.post(load, params={"expected_updated_at": result.json()["updated_at"]}).status_code == 200
        assert client.put(project_url, json={"config": previous["config"], "expected_updated_at": previous["updated_at"]}).status_code == 409
        tree = {v["id"]: v["parent_id"] for v in client.get(history).json()}
        assert tree == {left: None, right: None, leaf: left}
        working = client.get(f"/api/performances/{owner}").json()["config"]
        assert working["tempo"] == 130 and "versionBase" not in working
        archive = client.get(f"/api/bundles/export/project/{owner}").content
        restored = client.post("/api/bundles/import/project?folder=", content=archive)
        assert restored.status_code == 201, restored.text
        assert remove(left, "subtree", [leaf]).json()["removed"] == sorted([left, leaf])
        assert remove(left, "subtree", []).status_code == 404
        assert remove(right, "reroot", []).status_code == 200
        assert client.get(history).json() == []
        assert branch("Restart", None)


def test_occurrence_loop_modes_round_trip_without_changing_a_joined_neighbor(tmp_path):
    from copy import deepcopy
    config = json.loads((Path(__file__).parent / "fixtures/clips/joined_bass_ending.json").read_text())
    config["version"] = 30
    arrangement = config["sequencer"]["clipArrangement"]
    arrangement["version"] = 6
    group, variation = arrangement["lanes"][0]["clips"][1]["children"]
    group["mode"], variation["mode"] = "once", "loop"
    zero = {"diatonicSteps": 0, "chromaticSemitones": 0}
    arrangement["lanes"][0]["clips"][1]["transposePlacements"] = [{
        "path": [variation["id"]], "plan": {"base": zero, "repetitions": []},
        "loopPlan": {"base": zero, "repetitions": [{"index": 1, "offset": {**zero, "chromaticSemitones": 5}}]},
    }]
    with _client(tmp_path) as client:
        response = client.post("/api/performances", json={"name": "Bass ending", "config": config})
        assert response.status_code == 201, response.text
        url = f'/api/performances/{response.json()["id"]}'
        assert client.get(url).json()["config"] == config
        for field in ("mode", "version"):
            bad = deepcopy(config)
            if field == "mode":
                bad["sequencer"]["clipArrangement"]["lanes"][0]["clips"][1]["children"][1][field] = "invalid"
            else:
                bad[field] = 29
            assert client.put(url, json={"config": bad}).status_code == 422
        assert client.get(url).json()["config"] == config


@pytest.mark.parametrize("destination", ["patch", "performance", "recovery"])
def test_asset_gc_and_reference_commit_are_serialized(tmp_path, monkeypatch, destination):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Event
    from backend.app.services.gen_asset_references import garbage_collect_audio_assets

    with _client(tmp_path) as client, ThreadPoolExecutor(2) as pool:
        container = client.app.state.container
        store = container.gen_asset_service
        asset = client.post("/api/assets/gen-audio", content=b"sample").json()
        path = store.resolve_audio_path(asset["stored_name"])
        os.utime(path, (0, 0))
        graph = {"nodes": [], "connections": [], "ui_layout": {"sfload_nodes": {"bank": {"sampleAsset": asset}}}}
        definition = {"name": "Asset race", "graph": graph}
        writes = {
            "patch": (client.post, "/api/patches", definition),
            "performance": (client.post, "/api/performances", {"name": "Score", "config": {"patchDefinitions": [definition]}}),
            "recovery": (client.put, "/api/app-state", {"state": {"instrumentTabs": [{"patch": definition}]}}),
        }
        write, url, payload = writes[destination]
        collected, resume = Event(), Event()
        original = store.garbage_collect_unreferenced_assets

        def paused(**kwargs):
            collected.set()
            assert resume.wait(5)
            return original(**kwargs)

        monkeypatch.setattr(store, "garbage_collect_unreferenced_assets", paused)
        gc = pool.submit(garbage_collect_audio_assets, container=container)
        assert collected.wait(5)
        write_started = Event()
        protect = store.protect_references
        def writer_lock():
            write_started.set()
            return protect()
        monkeypatch.setattr(store, "protect_references", writer_lock)
        saving = pool.submit(write, url, json=payload)
        try:
            assert write_started.wait(5) and not saving.done()
        finally:
            resume.set()
        gc.result(timeout=5)
        assert saving.result(timeout=5).is_success
        assert path.read_bytes() == b"sample"
        garbage_collect_audio_assets(container=container)
        assert path.exists()


@pytest.mark.parametrize("endpoint", ["patch", "performance"])
def test_native_export_respects_round_trip_json_limit(tmp_path, endpoint):
    payload = {"description": "é" * 32, "items": list(range(20))}
    limit = len(json.dumps(payload, separators=(",", ":"), ensure_ascii=False).encode())
    with _client(tmp_path, bundle_import_json_max_bytes=limit) as client:
        exported = client.post(f"/api/bundles/export/{endpoint}", json=payload)
        assert exported.status_code == 200, exported.text
        expanded = client.post("/api/bundles/import/expand", content=exported.content)
        assert expanded.json() == payload
        assert client.post("/api/bundles/import/expand", content=exported.content + b" ").status_code == 413
        payload["items"].append(21)
        assert client.post(f"/api/bundles/export/{endpoint}", json=payload).status_code == 413


@pytest.mark.parametrize("limits", [
    {"bundle_import_zip_max_members": 1}, {"bundle_import_zip_max_uncompressed_bytes": 16},
    {"gen_audio_asset_max_bytes": 4}, {"bundle_import_max_bytes": 64},
])
def test_native_export_rejects_archive_outside_import_limits(tmp_path, limits):
    audio = tmp_path / "gen_audio_assets"
    audio.mkdir()
    (audio / "tone.wav").write_bytes(b"RIFFsample")
    payload = {"graph": {"ui_layout": {"sfload_nodes": {"table": {"sampleAsset": {"stored_name": "tone.wav"}}}}}}
    with _client(tmp_path, **limits) as client:
        assert client.post("/api/bundles/export/patch", json=payload).status_code == 413


def test_authored_validation_matches_legacy_session_routes_and_levels(tmp_path):
    with _client(tmp_path) as client:
        src = client.post("/api/patches", json=_audio_source_patch_payload()).json()["id"]
        fx = client.post("/api/patches", json=_always_on_effect_patch_payload()).json()["id"]
        instruments = [{"id": "src", "patchId": src, "midiChannel": 1, "level": 6},
                       {"id": "fx", "patchId": fx, "midiChannel": 0, "effectSourceIds": ["src"]}]
        expected = client.post("/api/sessions/validate-instruments", json={"instruments": [
            {"id": "src", "patch_id": src, "midi_channel": 1, "level": 6},
            {"id": "fx", "patch_id": fx, "midi_channel": 0, "effect_source_ids": ["src"]}]}).json()
        def validate():
            return client.post("/api/performances/validate", json={"config": {"instruments": instruments}})
        result = validate()
        assert result.status_code == 200, result.text
        assert len([r for r in expected["resolved_routes"] if r["target_id"] == "fx"]) == 2
        assert result.json()["resolved_routes"] == expected["resolved_routes"]
        instruments[1]["effectSourceIds"] = ["missing"]
        assert validate().status_code == 422
        instruments[1]["effectSourceIds"] = ["src"]
        instruments[0]["level"] = 11
        assert validate().status_code == 422


def test_soundfont_nodes_with_colliding_identifiers_keep_separate_handles(tmp_path):
    with _client(tmp_path) as client:
        payload = _audio_source_patch_payload()
        graph = payload["graph"]
        banks = graph["ui_layout"]["sfload_nodes"] = {}
        for index, node in enumerate(("bank-a", "bank_a")):
            asset = client.post("/api/assets/gen-audio", headers={"X-File-Name": f"bank{index}.sf2"}, content=b"sfbk" + bytes([index])).json()
            banks[node] = {"sampleAsset": asset}
            player = f"player{index}"
            graph["nodes"].extend([{"id": node, "opcode": "sfload"}, {"id": player, "opcode": "sfinstr3", "params": {"instrnum": 0}}])
            graph["connections"].append({"from_node_id": node, "from_port_id": "ifilhandle", "to_node_id": player, "to_port_id": "ifilhandle"})
        patch = client.post("/api/patches", json=payload)
        assert patch.status_code == 201, patch.text
        session = client.post("/api/sessions", json={"patch_id": patch.json()["id"]}).json()["session_id"]
        compiled = client.post(f"/api/sessions/{session}/compile")
        assert compiled.status_code == 200, compiled.text
        lines = compiled.json()["orc"].splitlines()
        handles = [line.split()[0] for line in lines if ' sfload "' in line]
        assert len(set(handles)) == len(handles) == 2
        players = [line for line in lines if " sfinstr3 " in line]
        assert len(players) == 2 and all(handle in line.split(", ") for handle, line in zip(handles, players))


def test_instrument_clip_lanes_round_trip_and_reject_invalid_ownership(tmp_path):
    from copy import deepcopy

    config = _clip_score_config()
    model = config["sequencer"]["clipArrangement"]
    config["version"], model["version"] = 31, 7
    lane = model["lanes"][0]
    lane["instrumentId"] = "removed-piano"
    # A missing owner is a supported saved state. Its music stays editable.
    history = {"version": 2, "cursor": 1, "basis": deepcopy(model), "entries": [{
        "label": "Add instrument lane",
        "changes": [{"kind": "splice", "path": ["lanes"], "index": 0, "before": [], "after": [deepcopy(lane)]}],
        "deviceChange": {"action": "add", "source": "score", "device": config["sequencer"]["scoreTracks"][0],
                         "index": 0, "syncIds": []}}]}
    config["sequencer"]["clipHistory"] = history
    with _client(tmp_path) as client:
        saved = client.post("/api/performances", json={"name": "Parallel lanes", "config": config})
        assert saved.status_code == 201, saved.text
        url = f'/api/performances/{saved.json()["id"]}'
        assert client.get(url).json()["config"] == config
        state = {"version": 13, "sequencer": config["sequencer"]}
        assert client.put("/api/app-state", json={"state": state}).status_code == 200
        assert client.get("/api/app-state").json()["state"] == state
        bundle = {"format": "orchestron.performance", "version": 1, "performance":
            {"name": "Parallel lanes", "description": "", "config": config}, "patch_definitions": []}
        exported = client.post("/api/bundles/export/performance", json=bundle)
        assert exported.status_code == 200, exported.text
        restored = client.post("/api/bundles/import/expand", content=exported.content,
            headers={"X-File-Name": "lanes.orch.json", "Content-Type": "application/json"})
        assert restored.status_code == 200, restored.text
        assert restored.json()["performance"]["config"] == config
        for version, clip_version, instrument in [(30, 7, "piano"), (13, 7, "piano"), (31, 6, "piano"), (31, 7, "")]:
            bad = deepcopy(config)
            bad["version"] = version
            bad["sequencer"]["clipArrangement"]["version"] = clip_version
            bad["sequencer"]["clipArrangement"]["lanes"][0]["instrumentId"] = instrument
            assert client.put(url, json={"config": bad}).status_code == 422
        assert client.get(url).json()["config"] == config


@pytest.mark.parametrize("event_source", ["midiFile", "score"])
def test_parallel_note_schedules_match_live_attacks_and_releases_in_export(tmp_path, event_source):
    from collections import Counter
    from copy import deepcopy
    from backend.app.engine.midi_scheduler import EngineMidiScheduler
    from backend.app.models.session import SessionSequencerConfigRequest
    from backend.app.services.arpeggiator_runtime import PerformanceMidiRouter
    from backend.app.services.sequencer_runtime import SessionSequencerRuntime
    from backend.tests.test_sequencer_note_timing import Capture, advance

    payload = _performance_csd_export_payload()
    payload["eventSource"] = event_source
    q = 20160

    def device(name, music):
        return {"track_id": name, "midi_channel": 1, "length_beats": 4, "pad_loop_enabled": True,
                "clip_schedule": {"end": 4*q, "clips": [{"id": name, "start": 0, "length": 4*q,
                "content": [{"pad": 0, "length": 4*q}]}]}, "pads": [{"pad_index": 0, "length_beats": 4, **music}]}

    config = {"tracks": [device("melodic", {"steps": [64, None, 48, None]})],
              "score_tracks": [device("score", {"notes": [{"id": "sustain", "pitch": 48, "velocity": 96,
                              "start_ticks": 0, "duration_ticks": q}]})], "playback_end_step": 32}
    payload["sequencerConfig"] = config
    capture = Capture()
    scheduler = EngineMidiScheduler()
    def enqueue(message, *, source, delivery_delay_seconds=None, **kwargs):
        sample = capture.sample + round((delivery_delay_seconds or 0) * 6720)
        return scheduler.enqueue(message, source=source, target_engine_sample=sample)[0]

    router = PerformanceMidiRouter(enqueue_timestamped_midi=enqueue, current_engine_sample=lambda: capture.sample, output_name="test")
    runtime = SessionSequencerRuntime("parallel", router, "internal:loopback", (1,), lambda *_: None, clock_mode="render_driven")
    runtime.configure(SessionSequencerConfigRequest.model_validate(config))
    runtime.start()
    advance(runtime, capture, 4000)
    events = scheduler.drain_block(block_start_sample=0, block_end_sample=4000)
    live = Counter((e.target_engine_sample / 6720, e.message[1], e.message[0] == 144) for e in events if e.message[0] in (128, 144))
    assert live == Counter([(0, 64, True), (0, 48, True), (.125, 64, False), (.25, 48, True),
                            (.5, 48, False), (.5, 48, False)])
    # A separately supplied schedule with a stale channel still follows the saved rack owner.
    authored = _clip_score_config()["sequencer"]
    authored["scoreTracks"][0].update(id="score", midiChannel=7)
    authored["clipArrangement"].update(version=7)
    authored["clipArrangement"]["lanes"][0].update(id="score", instrumentId="piano")
    rack = payload["performanceExport"]["performance"]["config"]
    rack.update(version=31, sequencer=authored)
    rack["instruments"][0]["id"] = "piano"
    payload["sequencerConfig"] = deepcopy(config)
    payload["sequencerConfig"]["score_tracks"][0]["midi_channel"] = 7
    with _client(tmp_path) as client:
        response = client.post("/api/bundles/export/performance-csd", json=payload)
        assert response.status_code == 200, response.text
        with zipfile.ZipFile(BytesIO(response.content)) as archive:
            if event_source == "midiFile":
                messages = _midi_messages_with_absolute_ticks(archive.read("Offline_Export/Offline_Export.mid"))
                exported = Counter((tick / 960, msg.note, msg.type == "note_on") for tick, msg in messages
                                   if msg.type in ("note_on", "note_off"))
            else:
                csd = archive.read("Offline_Export/Offline_Export.csd").decode()
                score = [list(map(float, line.split()[2:])) for line in csd.splitlines() if line.startswith("i 1 ")]
                exported = Counter((at, int(note), True) for at, _, note, _ in score)
                exported.update((at + duration, int(note), False) for at, duration, note, _ in score)
            assert exported == live


@pytest.mark.parametrize("overlap", [False, True])
def test_named_clip_groups_round_trip_and_validate_membership(tmp_path, overlap):
    from copy import deepcopy
    config = _clip_score_config()
    config["version"] = 33 if overlap else 32
    model = config["sequencer"]["clipArrangement"]
    model["version"] = 9 if overlap else 8
    lane = model["lanes"][0]
    first = lane["clips"][0]
    for i in range(1, 4):
        lane["clips"].append({**first, "id": f"clip-{i}", "start": i * first["length"],
                              "children": [{**first["children"][0], "id": f"use-{i}"}]})
    model["clipGroups"] = [
        {"id": "a", "label": "Clip Group", "memberIds": [first["id"], "clip-1"]},
        {"id": "b", "label": "Clip Group", "memberIds": ["clip-1" if overlap else "clip-2", "clip-3"]},
    ]
    with _client(tmp_path) as client:
        created = client.post("/api/performances", json={"name": "Grouped", "config": config})
        assert created.status_code == 201, created.text
        endpoint = f"/api/performances/{created.json()['id']}"
        take = client.post("/api/performances/versions", json={
            "name": "Grouped", "label": "First take", "performance_id": created.json()["id"], "config": config
        })
        assert take.status_code == 201, take.text
        browsed = client.get(f"{endpoint}/versions/{take.json()['id']}/clips")
        assert browsed.json()["sequencer"]["clipArrangement"] == model
        state = {"version": 15 if overlap else 14, "sequencer": config["sequencer"]}
        assert client.put("/api/app-state", json={"state": state}).status_code == 200
        assert client.get("/api/app-state").json()["state"] == state
        payload = {"format": "orchestron.performance", "version": 1, "patch_definitions": [],
                   "performance": {"name": "Grouped", "description": "", "config": config}}
        bundle = client.post("/api/bundles/export/performance", json=payload)
        assert bundle.status_code == 200, bundle.text
        imported = client.post("/api/bundles/import/expand", content=bundle.content,
                               headers={"X-File-Name": "groups.orch.json", "Content-Type": "application/json"})
        assert imported.json()["performance"]["config"] == config
        if overlap:
            old = deepcopy(config)
            old["version"] = 32
            assert client.put(endpoint, json={"config": old}).status_code == 422
            old["sequencer"]["clipArrangement"]["version"] = 8
            assert client.put(endpoint, json={"config": old}).status_code == 422
        if not overlap:
            shared = deepcopy(model)
            shared["version"] = 9
            shared["clipGroups"][1]["memberIds"][0] = first["id"]
            for history in (
                {"version": 1, "cursor": 0, "entries": [{"label": "Group", "before": model, "after": shared}]},
                {"version": 2, "cursor": 0, "basis": model, "entries": [{"label": "Group", "changes": [
                    {"kind": "replace", "path": ["version"], "before": 8, "after": 9},
                    {"kind": "replace", "path": ["clipGroups"], "before": model["clipGroups"], "after": shared["clipGroups"]},
                ]}]},
            ):
                recoverable = {**config["sequencer"], "clipHistory": history}
                assert client.put("/api/app-state", json={"state": {"version": 14, "sequencer": recoverable}}).status_code == 422
                assert client.put("/api/app-state", json={"state": {"version": 15, "sequencer": recoverable}}).status_code == 200
        for members in ([first["id"]], [first["id"], "missing"], [first["id"], first["id"] if overlap else "clip-2"]):
            bad = deepcopy(config)
            bad["sequencer"]["clipArrangement"]["clipGroups"][0]["memberIds"] = members
            assert client.put(endpoint, json={"config": bad}).status_code == 422
        assert client.get(endpoint).json()["config"] == config


def test_counted_clip_round_trip_and_atomic_validation(tmp_path):
    from copy import deepcopy
    config = _clip_score_config()
    config["version"] = 34
    model = config["sequencer"]["clipArrangement"]
    model["version"] = 10
    clip = model["lanes"][0]["clips"][0]
    clip.update(mode="loop", placementCount=4)
    with _client(tmp_path) as client:
        result = client.post("/api/performances", json={"name": "Bass ending", "config": config})
        assert result.status_code == 201, result.text
        endpoint = f"/api/performances/{result.json()['id']}"
        state = {"version": 16, "sequencer": config["sequencer"]}
        assert client.put("/api/app-state", json={"state": state}).status_code == 200
        assert client.get("/api/app-state").json()["state"] == state
        bundle = client.post("/api/bundles/export/performance", json={"format": "orchestron.performance",
                             "version": 1, "patch_definitions": [], "performance": {"name": "Bass ending", "config": config}})
        assert bundle.status_code == 200, bundle.text
        imported = client.post("/api/bundles/import/expand", content=bundle.content, headers={
            "X-File-Name": "ending.orch.json", "Content-Type": "application/json"})
        assert imported.json()["performance"]["config"] == config
        for patch in ({"placementCount": 0}, {"mode": "once"}):
            bad = deepcopy(config)
            bad["sequencer"]["clipArrangement"]["lanes"][0]["clips"][0].update(patch)
            assert client.put(endpoint, json={"config": bad}).status_code == 422
        assert client.get(endpoint).json()["config"] == config


def test_arp_chord_bindings_require_v11_and_round_trip(tmp_path):
    from copy import deepcopy
    from backend.app.services.arpeggiator_migration import migrate_arpeggiators

    config = _clip_score_config()
    config["version"] = 35
    seq = config["sequencer"]
    seq["arpeggiators"] = [{"id": "arp", "inputChannel": 5, "targetChannel": 6}]
    model = seq["clipArrangement"]
    model["version"] = 11
    model["lanes"][0]["arpeggiatorId"] = "arp"
    model["lanes"].append({"source": "arpeggiator", "id": "arp", "targetInstrumentId": "synth",
                           "cycleTicks": None, "definitions": [], "clips": []})
    with _client(tmp_path) as client:
        config = migrate_arpeggiators(config)
        saved = client.post("/api/performances", json={"name": "ARP", "config": config})
        assert saved.status_code == 201, saved.text
        endpoint = f"/api/performances/{saved.json()['id']}"
        for version, expected in ((16, 422), (17, 200)):
            assert client.put("/api/app-state", json={"state": {"version": version, "sequencer": seq}}).status_code == expected
        for patch in ({"instrumentId": "synth"}, {"arpeggiatorId": "unknown"}, {"targetInstrumentId": "synth"}):
            bad = deepcopy(config)
            bad["sequencer"]["clipArrangement"]["lanes"][0].update(patch)
            assert client.put(endpoint, json={"config": bad}).status_code == 422
        assert client.get(endpoint).json()["config"] == config
        bundle = client.post("/api/bundles/export/performance", json={"format": "orchestron.performance", "version": 1,
                             "patch_definitions": [], "performance": {"name": "ARP", "config": config}})
        assert bundle.status_code == 200, bundle.text
        imported = client.post("/api/bundles/import/expand", content=bundle.content, headers={
            "X-File-Name": "arp.orch.json", "Content-Type": "application/json"})
        assert imported.json()["performance"]["config"] == config


def test_clip_mute_round_trip_and_version_checks(tmp_path):
    config = _clip_score_config()
    config["version"] = 36
    seq = config["sequencer"]
    model = seq["clipArrangement"]
    model["version"] = 12
    item = model["lanes"][0]["clips"][0]["children"][0]
    item["muted"] = True
    with _client(tmp_path) as client:
        saved = client.post("/api/performances", json={"name": "Mute", "config": config})
        assert saved.status_code == 201, saved.text
        endpoint = f"/api/performances/{saved.json()['id']}"
        assert client.get(endpoint).json()["config"] == config
        for version, expected in ((17, 422), (18, 200)):
            assert client.put("/api/app-state", json={"state": {"version": version, "sequencer": seq}}).status_code == expected
        assert client.put(endpoint, json={"config": {**config, "version": 35}}).status_code == 422
        model["version"] = 11
        assert client.put(endpoint, json={"config": config}).status_code == 422
        model["version"] = 12
        item["muted"] = 1
        assert client.put(endpoint, json={"config": config}).status_code == 422
        item.update(muted=True, restTicks=20160)
        del item["definitionId"]
        assert client.put(endpoint, json={"config": config}).status_code == 422


def test_midictrl_instrument_automation_uses_patch_cc(tmp_path):
    from backend.tests.csound_test_support import load_patch_fixture
    from backend.tests.test_instrument_automation import automation_wire

    data = load_patch_fixture("performance_controller_midi").model_dump(mode="json", by_alias=True)
    data["graph"]["nodes"].append({"id": "tone", "opcode": "midictrl", "params": {"inum": 74}})
    with _client(tmp_path) as client:
        patch = client.post("/api/patches", json=data).json()
        assert patch["midi_inputs"] == [{"node_id": "tone", "cc": 74, "label": ""}]
        assert client.get("/api/patches").json()[0]["midi_inputs"] == patch["midi_inputs"]
        session = client.post("/api/sessions", json={"instruments": [{"id": "one", "patch_id": patch["id"]}]}).json()["session_id"]
        url = f"/api/sessions/{session}/sequencer/config"
        wire = automation_wire()
        track = wire["controller_tracks"][0]
        track["automation_target"]["controller_node_ids"] = ["tone"]
        assert client.put(url, json=wire).status_code == 422
        track["controller_number"] = 74
        assert client.put(url, json=wire).status_code == 200


@pytest.mark.parametrize("source", ["midiFile", "score"])
def test_controller_gate_csd_exports_pulses_and_holds(tmp_path: Path, source) -> None:
    payload = _performance_csd_export_payload()
    payload["eventSource"] = source
    payload["performanceExport"]["performance"]["config"]["version"] = 37
    payload["performanceExport"]["patch_definitions"][0]["graph"]["nodes"].append({
        "id": "reader", "opcode": "ctrl7", "params": {"ichan": 1, "ictlno": 1},
    })
    track = payload["sequencerConfig"]["controller_tracks"][0]
    track.update(controller_mode="gate", reset_value=12, gate_percent=50, target_channels=[1])
    track["pads"][0]["gate_steps"] = [127, "hold", 90, 90]
    with _client(tmp_path) as client:
        response = client.post("/api/bundles/export/performance-csd", json=payload)
        assert response.status_code == 200, response.text
    with zipfile.ZipFile(BytesIO(response.content)) as archive:
        if source == "midiFile":
            midi = archive.read("Offline_Export/Offline_Export.mid")
            events = [(tick, msg.value) for tick, msg in _midi_messages_with_absolute_ticks(midi)
                      if msg.type == "control_change" and msg.control == 1 and msg.channel == 0]
            assert [v for _, v in events] == [12, 127, 12, 90, 12, 90, 12, 12]
            assert [tick for tick, _ in events[:-1]] == [n * (events[3][0] // 4) for n in (0, 0, 3, 4, 5, 6, 7)]
        else:
            csd = archive.read("Offline_Export/Offline_Export.csd").decode()
            rows = [line.split() for line in csd.splitlines() if line.startswith("i 9000 ")]
            assert [int(row[5]) for row in rows] == [12, 127, 12, 90, 12, 90, 12]
            assert [float(row[2]) for row in rows] == pytest.approx([0, 0, .1875, .25, .3125, .375, .4375])


def test_no_startup_reset_formats_and_native_bundle(tmp_path):
    payload = _performance_csd_export_payload()["performanceExport"]
    config = payload["performance"]["config"]
    track = {"controllerMode": "step", "noStartupReset": True, "pads": [{"steps": [None, 116]}]}
    seq = {"controllerSequencers": [track]}
    config.update(version=39, sequencer=seq)
    with _client(tmp_path) as client:
        result = client.post("/api/bundles/export/performance", json=payload)
        assert result.status_code == 200, result.text
        restored = result.json()["performance"]["config"]
        assert restored["version"] == 39 and restored["sequencer"] == seq
        for version, status in ((20, 422), (21, 200)):
            response = client.put("/api/app-state", json={"state": {"version": version, "sequencer": seq}})
            assert response.status_code == status, response.text
        config["version"] = 38
        assert client.post("/api/performances", json=payload["performance"]).status_code == 422
        config["version"] = 39
        track["noStartupReset"] = 1
        assert client.post("/api/performances", json=payload["performance"]).status_code == 422


def test_controller_gate_saved_performance_and_recovery_versions(tmp_path):
    track = {"controllerMode": "gate", "gatePercent": 40, "resetValue": 8,
             "pads": [{"gateSteps": [127, "hold", None, 0]}]}
    seq = {"controllerSequencers": [track]}
    config = {"version": 37, "sequencer": seq}
    with _client(tmp_path) as client:
        saved = client.post("/api/performances", json={"name": "Gates", "config": config})
        assert saved.status_code == 201, saved.text
        endpoint = f"/api/performances/{saved.json()['id']}"
        assert client.get(endpoint).json()["config"]["sequencer"] == seq
        for version, expected in ((18, 422), (19, 200)):
            assert client.put("/api/app-state", json={"state": {"version": version, "sequencer": seq}}).status_code == expected
        assert client.put(endpoint, json={"config": {**config, "version": 36}}).status_code == 422
        track["pads"][0]["gateSteps"][1] = "invalid"
        assert client.put(endpoint, json={"config": config}).status_code == 422


def test_pitch_opcode_catalog(tmp_path):
    with _client(tmp_path) as client:
        catalog = {item["name"]: item for item in client.get("/api/opcodes").json()}
    signatures = {
        "cpstuni": ("index ifn", "ii", "icps"),
        "cpstun": ("ktrig kindex kfn", "kkk", "kcps"),
        "cpstmid": ("ifn", "i", "icps"),
        "cpsxpch": ("ipch iequal irepeat ibase", "iiii", "icps"),
        "cpsmidinn": ("midinn", "k", "kcps"),
        "cpsmidinn_i": ("midinn", "i", "icps"),
        "cpspch": ("pch", "k", "kcps"),
        "cpspch_i": ("pch", "i", "icps"),
        "cpsmidib": ("irange", "i", "kcps"),
        "cpsmidib_i": ("irange", "i", "icps"),
    }
    for name, (ports, rates, output) in signatures.items():
        spec = catalog[name]
        assert spec["documentation_url"] == f"https://csound.com/docs/manual/{name.removesuffix('_i')}.html"
        assert [p["id"] for p in spec["inputs"]] == ports.split()
        assert "".join(p["signal_type"] for p in spec["inputs"]) == rates
        assert [(p["id"], p["signal_type"]) for p in spec["outputs"]] == [(output, output[0])]
        for port in spec["inputs"]:
            assert port["required"] == (port["id"] != "irange")
            if port["id"] in {"ifn", "kfn", "irange"}:
                assert port["default"] is None
            if port["signal_type"] == "k":
                assert set(port["accepted_signal_types"]) == {"k", "i"}


def test_timing_and_comparison_opcode_catalog(tmp_path):
    with _client(tmp_path) as client:
        catalog = {item["name"]: item for item in client.get("/api/opcodes").json()}
    rates = {
        "metro": ("ki", "k"), "changed2": ("kkkk", "k"), "trigger": ("kkk", "k"),
        "timeinsts": ("", "k"), "delay1": ("ai", "a"),
        "samphold": ("kkii", "k"), "samphold_a": ("aaii", "a"),
    }
    for op in ("min", "max"):
        for suffix, rate in (("", "k"), ("_i", "i"), ("_a", "a")):
            rates[op + suffix] = (rate * 4, rate)
    for name, (inputs, output) in rates.items():
        spec = catalog[name]
        assert "".join(port["signal_type"] for port in spec["inputs"]) == inputs
        assert [port["signal_type"] for port in spec["outputs"]] == [output]
        assert spec["documentation_url"] == f"https://csound.com/docs/manual/{name.split('_')[0]}.html"
    assert set(catalog["samphold_a"]["inputs"][1]["accepted_signal_types"]) == {"a", "k", "i"}


def test_markov_preset_performance_round_trip(tmp_path: Path) -> None:
    slot = {"name": "Verse", "keys": ["60", "62"], "off": ["62"], "activity": [100, 45.5],
            "rows": [[75, 25], [50, 50], [100, 0]]}
    banks = {"melody": [slot] + [None] * 9, "duration": [None] * 10}
    payload = {"name": "Verse", "config": {"version": 22, "markovPresets": banks}}
    with _client(tmp_path) as client:
        saved = client.post("/api/performances", json=payload)
        assert saved.status_code == 201, saved.text
        loaded = client.get("/api/performances/" + saved.json()["id"]).json()
        assert loaded["config"]["markovPresets"] == banks
        slot["rows"].pop()
        assert client.post("/api/performances", json=payload).status_code == 422


def test_clouds_session_publishes_tempo_once_per_change(tmp_path, monkeypatch):
    from backend.tests.csound_test_support import load_patch_fixture

    patch = load_patch_fixture("granular_clouds")
    with _client(tmp_path) as client:
        created = client.post("/api/patches", json=patch.model_dump(mode="json", exclude={"id", "created_at", "updated_at"}))
        assert created.status_code == 201, created.text
        saved = created.json()
        native = client.post("/api/bundles/export/patch", json={**saved, "sourcePatchId": saved["id"]})
        assert native.status_code == 200, native.text
        preview = client.post("/api/bundles/import/expand?preview=true", content=native.content,
                              headers={"X-File-Name": "Granular_Clouds.orch.instrument.json"})
        assert preview.status_code == 200 and preview.json()["graph"] == saved["graph"]
        session = client.post("/api/sessions", json={"instruments": [
            {"id": "cloud", "patch_id": saved["id"], "midi_channel": 0}]})
        assert session.status_code == 201, session.text
        identity = session.json()["session_id"]
        base = "/api/sessions/" + identity
        assert client.post(base + "/compile").status_code == 200
        assert client.post(base + "/start").status_code == 200
        worker = client.app.state.container.session_service._sessions[identity].worker
        writes = []
        monkeypatch.setattr(worker, "queue_control_channels", writes.append)
        with client.websocket_connect(f"/ws/sessions/{identity}/browser-clock") as socket:
            socket.send_json({"type": "claim_controller", "audio_context_sample_rate": 48000,
                              "queue_low_water_frames": 1024, "queue_high_water_frames": 2048,
                              "max_blocks_per_request": 8})
            assert socket.receive_json()["type"] == "stream_config"
            for bpm in (137, 137, 92):
                config = {"timing": {"tempo_bpm": bpm}, "tracks": [{"track_id": "lead", "length_beats": 1,
                          "pads": [{"pad_index": 0, "length_beats": 1, "steps": [60]}]}]}
                response = client.put(base + "/sequencer/config", json=config)
                assert response.status_code == 200, response.text
                socket.send_json({"type": "request_render", "block_count": 8})
                assert socket.receive_json()["type"] == "render_chunk"
                socket.receive_bytes()
            socket.send_json({"type": "release_controller"})
        assert writes == [{"vcs_cloud_bpm": 137}, {"vcs_cloud_bpm": 92}]


def test_workspace_retains_only_preexisting_missing_soundfont_bindings(tmp_path):
    from copy import deepcopy
    from backend.app.services.gen_asset_references import garbage_collect_audio_assets

    with _client(tmp_path) as client:
        asset = client.post("/api/assets/gen-audio", headers={"X-File-Name": "bank.sf2"}, content=b"sfbk").json()
        path = client.app.state.container.gen_asset_service.resolve_audio_path(asset["stored_name"])
        layout = {"sfload_nodes": {"bank": {"sampleAsset": asset}}}
        patch = {"id": "kit", "graph": {"ui_layout": layout, "nodes": [], "connections": []}}
        state = {"instrumentTabs": [{"id": "draft", "patch": patch}], "performanceName": "Before"}
        url = "/api/app-state?return_state=false"
        assert client.put(url, json={"state": state}).status_code == 204
        os.utime(path, (0, 0))
        garbage_collect_audio_assets(container=client.app.state.container)
        assert path.read_bytes() == b"sfbk"
        path.rename(tmp_path / "offline.sf2")
        state["performanceName"] = "After"
        assert client.put(url, json={"state": state}).status_code == 204
        changed = deepcopy(state)
        changed["instrumentTabs"][0]["id"] = "another"
        assert client.put(url, json={"state": changed}).status_code == 422
        changed = deepcopy(state)
        changed["instrumentTabs"][0]["patch"]["graph"]["ui_layout"]["sfload_nodes"]["bank"]["sampleAsset"]["size_bytes"] = 17
        assert client.put(url, json={"state": changed}).status_code == 422
        assert client.get("/api/app-state").json()["state"] == state
        assert client.post("/api/patches", json={"name": "Missing", "graph": patch["graph"]}).status_code == 422


def test_gen01_alias_can_be_rebuilt_after_cleanup_without_losing_source(tmp_path):
    store = GenAssetService(tmp_path, gc_min_age_seconds=0)
    asset = store.import_audio_chunks_with_stored_name(stored_name="source.aiff", chunks=[b"orig", b"inal"])
    code = store.ensure_gen01_numeric_filecode_alias(asset.stored_name)
    alias = tmp_path / f"soundin.{code}"
    assert alias.read_bytes() == b"original"
    assert store.garbage_collect_unreferenced_assets(referenced_stored_names=[]) == 1
    assert not alias.exists()
    assert store.resolve_audio_path(asset.stored_name).read_bytes() == b"original"
    assert store.ensure_gen01_numeric_filecode_alias(asset.stored_name) == code
    assert alias.read_bytes() == b"original"


def test_staging_names_are_reserved_and_only_expired_staging_is_removed(tmp_path):
    store = GenAssetService(tmp_path, gc_min_age_seconds=60)
    token = "12345678-1234-1234-1234-123456789012"
    for name in [f".{token}.wav.upload", f".source.wav.{token}.import"]:
        with pytest.raises(ValueError):
            store.import_audio_chunks_with_stored_name(stored_name=name, chunks=[b"original"])
        path = tmp_path / name
        path.write_bytes(b"pending")
        assert store.garbage_collect_unreferenced_assets(referenced_stored_names=[]) == 0
        os.utime(path, (0, 0))
        assert store.garbage_collect_unreferenced_assets(referenced_stored_names=[]) == 1
        assert not path.exists()


def test_song_material_invalid_capture_is_atomic(tmp_path: Path) -> None:
    from backend.tests.test_song_materials import fragment

    with _client(tmp_path) as client:
        body = fragment()
        for change in ({"name": " "}, {"version": 99}, {"content": {}}, {"devices": []},
                       {"racks": [{"bindings": [{"binding": {"id": "a", "patchId": "missing"}}]}]}):
            assert client.post("/api/song-materials", json={**body, **change}).status_code == 422
        assert client.get("/api/song-materials").json() == []


@pytest.mark.parametrize("edit", ["material", "instrumentDeletion"])
def test_song_material_preserves_history_only_samples_across_native_transfer(tmp_path, edit):
    from backend.app.services.gen_asset_references import garbage_collect_audio_assets
    from backend.tests.test_song_materials import fragment

    with _client(tmp_path / "source", gen_audio_asset_gc_min_age_seconds=0) as client:
        payload, sample = _sample_player_api_payload(client, "tiny.wav")
        exported = payload["performanceExport"]
        config = exported["performance"]["config"]
        binding = config["instruments"].pop()
        binding["sampleAssets"] = config.pop("sampleAssets")
        rack = {"ownerId": binding["id"], "bindings": [{"binding": binding, "index": 0}],
                "routes": [], "insertOwners": {}, "layout": {}, "banks": {}, "mixer": {"strips": {}, "sends": {}}}
        capture = {**fragment(), "patterns": False, "racks": [rack], "sampleAssets": binding["sampleAssets"]}
        saved = client.post("/api/song-materials", json=capture)
        assert saved.status_code == 201, saved.text
        garbage_collect_audio_assets(container=client.app.state.container)
        config["version"] = 31
        operation = ({"racks": [rack], "devices": [], "presets": []} if edit == "material"
                     else {"ownerId": binding["id"], "rack": rack, "devices": []})
        config.setdefault("sequencer", {})["clipHistory"] = {"version": 2, "cursor": int(edit != "material"), "entries": [
            {"label": "Sample", "changes": [], edit: operation}
        ]}
        response = client.post("/api/bundles/export/performance", json=exported)
        assert response.status_code == 200, response.text
        bundle = response.content
        with zipfile.ZipFile(BytesIO(bundle)) as archive:
            for key in ("source", "playback"):
                assert "audio/" + sample["asset"][key]["stored_name"] in archive.namelist()
    with _client(tmp_path / "destination", gen_audio_asset_gc_min_age_seconds=0) as client:
        source = binding["patchId"]
        staged = client.post("/api/bundles/import/stage", content=bundle)
        assert staged.status_code == 200, staged.text
        plan = {"patches": [{"type": "create", "id": "restored-kit", "sourcePatchId": source, "name": "Restored"}],
                "performance": {"type": "create", "payload": {"name": "Imported", "patchIds": []}}}
        imported = client.post("/api/bundles/import/stage/commit", headers={"X-Import-Token": staged.json()["token"]},
                               json=plan)
        assert imported.status_code == 200, imported.text
        saved = client.get("/api/performances/" + imported.json()["performance"]["id"]).json()["config"]
        from backend.app.models.rack_bindings import history_bindings
        [restored] = history_bindings(saved)
        assert restored == {**binding, "patchId": "restored-kit"}
        garbage_collect_audio_assets(container=client.app.state.container)
        store = client.app.state.container.gen_asset_service
        for key in ("source", "playback"):
            assert store.resolve_audio_path(sample["asset"][key]["stored_name"]).is_file()


def test_song_material_isolated_preview_requires_frozen_patches_and_ignores_host_midi(tmp_path, monkeypatch):
    from backend.app.services.midi_service import INTERNAL_LOOPBACK_ID
    from backend.tests.csound_test_support import load_patch_fixture

    with _client(tmp_path) as client:
        service = client.app.state.container.session_service
        monkeypatch.setattr(service, "_resolve_default_midi_input_id", lambda: "host-keyboard")
        patch = load_patch_fixture("dx7").model_dump(mode="json")
        request = {
            "isolated": True,
            "session": {"instruments": [{"id": "voice", "patch_id": patch["id"], "midi_channel": 1}]},
            "patches": [patch],
        }
        url = "/api/sessions/preview"
        rejected = client.post(url, json={**request, "patches": [{**patch, "id": "other"}]})
        assert rejected.status_code == 422
        assert not service._sessions
        response = client.post(url, json=request)
        assert response.status_code == 201, response.text
        identity = response.json()["session_id"]
        assert service._sessions[identity].midi_input == INTERNAL_LOOPBACK_ID
        assert client.get("/api/patches").json() == []
        assert client.delete("/api/sessions/" + identity).is_success
        assert not service._sessions


def test_instrument_controller_requires_only_its_owners_channel(tmp_path):
    config = _clip_score_config()
    config.update(version=31, instruments=[{"id": "synth", "patchId": "patch", "midiChannel": 6}])
    seq = config["sequencer"]
    track = {"id": "cc", "targetChannels": [6], "controllerNumber": 24}
    seq["controllerSequencers"] = [track]
    model = seq["clipArrangement"]
    model["version"] = 7
    model["lanes"].append({"id": "cc", "source": "controller", "instrumentId": "synth",
                           "definitions": [], "clips": [], "cycleTicks": None})
    with _client(tmp_path) as client:
        saved = client.post("/api/performances", json={"name": "Insert control", "config": config})
        assert saved.status_code == 201, saved.text
        url = f'/api/performances/{saved.json()["id"]}'
        assert client.get(url).json()["config"] == config
        for channels in ([], [2], [2, 6], [6, 6]):
            track["targetChannels"] = channels
            assert client.put(url, json={"config": config}).status_code == 422
        track.update(targetChannels=[6], automationTarget={"instrumentId": "synth", "controllerNodeIds": ["gain"]})
        assert client.put(url, json={"config": config}).status_code == 422


def test_staged_native_import_remaps_without_resending_config(tmp_path, monkeypatch):
    from backend.app.models.export import ExportedPatchDefinition

    validated = []
    validate = ExportedPatchDefinition.model_validate

    def counted(raw, **kwargs):
        validated.append(raw["sourcePatchId"])
        return validate(raw, **kwargs)

    monkeypatch.setattr(ExportedPatchDefinition, "model_validate", staticmethod(counted))
    patch = {**_minimal_patch_payload(name="Lead"), "sourcePatchId": "original"}
    config = {"instruments": [{"id": "lead", "patchId": "original", "patchName": "Lead"}],
              "parts": ["𝄞" * 12000] * 30}
    payload = {"format": "orchestron.performance", "version": 1, "patch_definitions": [patch],
               "performance": {"name": "Song", "config": config}}
    with _client(tmp_path) as client:
        exported = client.post("/api/bundles/export/performance", json=payload)
        assert exported.status_code == 200, exported.text[:200]
        stage = client.post("/api/bundles/import/stage", content=exported.content)
        assert stage.status_code == 200 and len(stage.content) < 1024
        assert validated == ["original", "original"]  # One export and one preview.
        preview = stage.json()["preview"]
        assert preview["performance"]["config"]["instruments"][0]["patchId"] == "original"
        assert not client.get("/api/patches").json()
        headers = {"X-Import-Token": stage.json()["token"]}
        plan = {"patches": [{"id": "target", "sourcePatchId": "original", "type": "create", "name": "New lead"}],
                "performance": {"type": "create", "payload": {"name": "Copy", "patchIds": ["target"]}}}
        url = "/api/bundles/import/stage/commit"
        result = client.post(url, headers=headers, json=plan)
        assert result.status_code == 200 and len(result.content) < 256, result.text[:200]
        assert validated == ["original"] * 3  # Commit rereads the staged file once.
        assert client.post(url, headers=headers, json=plan).status_code == 410
        saved = client.get("/api/performances/" + result.json()["performance"]["id"]).json()
        assert saved["config"]["parts"] == config["parts"]
        assert saved["config"]["instruments"][0]["patchId"] == "target"
        assert client.get("/api/patches/target").json()["name"] == "New lead"


def _history_import(client):
    response = client.post("/api/patches", json={
        **_minimal_patch_payload(name="Kit"), "instrument_type": "percussion"})
    assert response.status_code == 201, response.text
    hidden = response.json()
    old = {"id": "recover", "patchName": "Old", "patchId": "old", "midiChannel": 2}
    binding = {"id": "current", "patchId": "lead", "patchName": "Lead", "midiChannel": 1}
    rack = {"bindings": [{"binding": old}]}
    entries = [{"material": {"racks": [rack]}}, {"instrumentDeletion": {"rack": rack}}]
    config = {"version": 34, "instruments": [binding], "versionBase": {"parent": "foreign"},
              "sequencer": {"clipHistory": {"version": 2, "entries": entries}}}
    doc = {"format": "orchestron.performance", "version": 1,
           "patch_definitions": [dict(_minimal_patch_payload(name="Lead"), sourcePatchId="lead"),
                                 dict(_minimal_patch_payload(name="Old"), sourcePatchId="old")],
           "performance": {"name": "Source", "config": config}}
    stage = client.post("/api/bundles/import/stage", json=doc)
    assert stage.status_code == 200, stage.text
    assert stage.json()["revisionedPlan"] == 1
    assert stage.json()["preview"]["historyBindings"] == [{"patchName": "Old", "patchId": "old"}]
    plan = {"requireResolved": True, "patches": [
        {"type": "create", "name": "New lead", "id": "target", "sourcePatchId": "lead"}],
        "reusedPatches": [{"id": hidden["id"], "sourcePatchId": "old", "expected_updated_at": hidden["updated_at"]}],
        "performance": {"type": "create", "payload": {"name": "Song", "patchIds": ["target"]}}}
    return {"X-Import-Token": stage.json()["token"]}, plan, hidden


def test_revisioned_import_remaps_history_and_embeds_destination_definitions(tmp_path):
    from backend.app.models.rack_bindings import history_bindings

    with _client(tmp_path) as client:
        headers, plan, hidden = _history_import(client)
        result = client.post("/api/bundles/import/stage/commit", headers=headers, json=plan)
        assert result.status_code == 200, result.text
        saved = client.get("/api/performances/" + result.json()["performance"]["id"]).json()["config"]
        assert "versionBase" not in saved
        assert saved["instruments"][0]["patchName"] == "New lead"
        assert [(b["patchName"], b["patchId"]) for b in history_bindings(saved)] == [("Kit", hidden["id"])] * 2
        embedded = {item["sourcePatchId"]: item for item in saved["patchDefinitions"]}
        assert set(embedded) == {"target", hidden["id"]}
        assert embedded[hidden["id"]]["instrumentType"] == "percussion"


@pytest.mark.parametrize(("scenario", "code"), [
    ("stale reuse", 409), ("missing revision", 400), ("implicit reuse", 400), ("missing history", 400),
    ("rack mismatch", 400), ("name conflict", 409), ("stale project", 409), ("stale patch", 409),
])
def test_revisioned_import_rejects_partial_or_stale_choices(tmp_path, scenario, code):
    from backend.app.models.patch import PatchCreateRequest

    with _client(tmp_path) as client:
        headers, plan, hidden = _history_import(client)
        original = client.post("/api/performances", json={"name": "Song", "config": {"version": 22}}).json()
        project = plan["performance"]
        if scenario != "name conflict":
            project.update(type="update", performanceId=original["id"], expected_updated_at=original["updated_at"])
        if scenario == "missing revision":
            plan["reusedPatches"][0].pop("expected_updated_at")
        if scenario == "implicit reuse":
            # A null target must never silently pick up a matching local source ID.
            client.app.state.container.patch_service.create_patch(
                PatchCreateRequest.model_validate(_minimal_patch_payload(name="Local")), patch_id="lead")
            project["payload"]["patchIds"] = [None]
        if scenario == "missing history":
            plan["reusedPatches"].clear()
        if scenario == "rack mismatch":
            project["payload"]["patchIds"] = [hidden["id"]]
        if scenario == "stale project":
            client.put("/api/performances/" + original["id"], json={"description": "changed"}).raise_for_status()
        if scenario == "stale patch":
            plan["reusedPatches"].clear()
            plan["patches"].append({"type": "update", "sourcePatchId": "old", "id": hidden["id"],
                                    "name": "Kit", "expected_updated_at": hidden["updated_at"]})
        if scenario in ("stale reuse", "stale patch"):
            client.put("/api/patches/" + hidden["id"], json={"description": "changed"}).raise_for_status()

        before = [client.get("/api/" + kind).json() for kind in ("patches", "performances")]
        result = client.post("/api/bundles/import/stage/commit", headers=headers, json=plan)
        assert result.status_code == code, result.text
        assert [client.get("/api/" + kind).json() for kind in ("patches", "performances")] == before
        assert client.get("/api/patches/target").status_code == 404


def test_staged_zip_cancel_rollback_and_commit(tmp_path):
    with _client(tmp_path) as client:
        def stage():
            response = client.post("/api/bundles/import/stage", content=_transactional_import_zip())
            assert response.status_code == 200, response.text
            return {"X-Import-Token": response.json()["token"]}

        headers = stage()
        assert client.delete("/api/bundles/import/stage", headers=headers).status_code == 204
        url = "/api/bundles/import/stage/commit"
        plan = {"patches": [{"id": "target", "sourcePatchId": "source", "type": "create", "name": "Lead"}]}
        assert client.post(url, headers=headers, json=plan).status_code == 410
        invalid = {"patches": [{**plan["patches"][0], "type": "update"}]}
        assert client.post(url, headers=stage(), json=invalid).status_code == 404
        assert not list((tmp_path / "gen_audio_assets").iterdir())
        assert client.post(url, headers=stage(), json=plan).status_code == 200
        assert (tmp_path / "gen_audio_assets" / "import.sf2").read_bytes() == b"RIFF fake test soundfont"


@pytest.mark.parametrize("fmt,bits", [("wav", 32), ("wav", 16), ("aiff", 24), ("flac", 24), ("mp3", 16)])
@pytest.mark.parametrize("rate", [44100, 48000])
def test_audio_render_job(tmp_path, fmt, bits, rate):
    import time
    from backend.app.services.render_jobs import formats
    if fmt not in formats():
        pytest.skip("Native audio rendering dependencies unavailable")
    with _client(tmp_path) as client:
        response = client.post("/api/render-jobs", params=dict(format=fmt, sampleRate=rate, bits=bits,
                               bitrate=320, normalize=False), headers={"X-Render-Client": "0123456789abcdef"},
                               json=_performance_csd_export_payload())
        assert response.status_code == 202, response.text
        path = "/api/render-jobs/" + response.json()["id"]
        headers = {"X-Render-Token": response.json()["token"]}
        assert client.get(path, headers={"X-Render-Token": "wrong"}).status_code == 404
        for _ in range(200):
            state = client.get(path, headers=headers).json()
            if state["status"] in ("completed", "failed"):
                break
            time.sleep(.1)
        assert state["status"] == "completed", state
        assert state["peak"] == pytest.approx(.1)
        assert state["durationSeconds"] == 2.5
        from backend.app.services.render_jobs import clean_abandoned
        clean_abandoned()  # Retained downloads must survive sweeping.
        download = client.get(path + "/download", headers=headers)
        assert download.status_code == 200
        assert download.content.startswith({"wav": b"RIFF", "aiff": b"FORM", "flac": b"fLaC", "mp3": b"ID3"}[fmt])


def test_render_job_cancel_and_lease(tmp_path):
    import time
    from backend.app.services.render_jobs import formats
    if not formats():
        pytest.skip("Audio dependencies unavailable")
    with _client(tmp_path) as client:
        manager = client.app.state.render_jobs
        manager.settings.render_workers = 1
        def submit(owner):
            response = client.post("/api/render-jobs?format=wav&sampleRate=48000&bits=32&bitrate=320&normalize=false",
                                   headers={"X-Render-Client": owner * 16}, json=_performance_csd_export_payload())
            assert response.status_code == 202, response.text
            key = response.json()["id"]
            return "/api/render-jobs/" + key, {"X-Render-Token": response.json()["token"]}, manager.jobs[key]

        path, headers, job = submit("a")
        queued_path, queued_headers, queued = submit("b")
        assert manager.settings.render_lease == 900
        with manager.lock:
            queued.seen -= 840
        assert client.get(queued_path, headers=queued_headers).status_code == 200
        with manager.lock:
            assert time.monotonic() - queued.seen < 60
        for _ in range(100):
            if (job.directory / "group").exists():
                break
            time.sleep(.02)
        pid = int((job.directory / "group").read_text())
        with manager.lock:
            queued.seen -= 901
        for _ in range(2):
            assert client.delete(path, headers=headers).status_code == 200
        for _ in range(100):
            if job.finished and queued.finished:
                break
            time.sleep(.1)
        assert job.state["status"] == queued.state["status"] == "cancelled"
        assert not job.directory.exists() and not queued.directory.exists()
        with pytest.raises(ProcessLookupError):
            os.killpg(pid, 0)


def test_render_sample_tail_and_normalize(tmp_path):
    import time
    import numpy as np
    from backend.app.services.render_jobs import formats
    if not formats():
        pytest.skip("Audio dependencies unavailable")
    with _client(tmp_path) as client:
        payload, _ = _sample_player_api_payload(client, "long.wav")
        response = client.post("/api/render-jobs?format=wav&sampleRate=44100&bits=32&bitrate=320&normalize=true",
                               headers={"X-Render-Client": "1234567890123456"}, json=payload)
        assert response.status_code == 202, response.text
        path = "/api/render-jobs/" + response.json()["id"]
        headers = {"X-Render-Token": response.json()["token"]}
        for _ in range(150):
            state = client.get(path, headers=headers).json()
            if state["status"] in ("completed", "failed"):
                break
            time.sleep(.1)
        assert state["status"] == "completed", state
        assert state["durationSeconds"] > 2.5
        wav = client.get(path + "/download", headers=headers).content
        pcm = np.frombuffer(wav, "<f4", offset=wav.index(b"data") + 8)
        assert np.max(np.abs(pcm)) == pytest.approx(10 ** (-1/20), abs=1e-5)


def test_render_clipping_decision(tmp_path):
    import time
    from backend.app.services.render_jobs import formats
    if not formats():
        pytest.skip("Audio dependencies unavailable")
    payload = _performance_csd_export_payload()
    payload["performanceExport"]["patch_definitions"][0]["graph"]["nodes"][0]["params"]["value"] = 1.25
    with _client(tmp_path) as client:
        response = client.post("/api/render-jobs?format=flac&sampleRate=48000&bits=16&bitrate=320&normalize=false",
                               headers={"X-Render-Client": "1234567890123456"}, json=payload)
        assert response.status_code == 202, response.text
        path = "/api/render-jobs/" + response.json()["id"]
        headers = {"X-Render-Token": response.json()["token"]}
        for target in ["awaiting_confirmation", "completed"]:
            for _ in range(150):
                state = client.get(path, headers=headers).json()
                if state["status"] in (target, "failed"):
                    break
                time.sleep(.1)
            assert state["status"] == target, state
            if target == "awaiting_confirmation":
                assert client.post(path + "/continue?normalize=true", headers=headers).status_code == 200
                assert client.get(path, headers=headers).json()["status"] != "awaiting_confirmation"
                assert client.post(path + "/continue?normalize=false", headers=headers).status_code == 409


def test_five_background_exports_share_client_but_cancel_independently(tmp_path):
    import time
    from concurrent.futures import ThreadPoolExecutor
    from backend.app.services.render_jobs import formats
    if not formats():
        pytest.skip("Native renderer unavailable")
    with _client(tmp_path) as client:
        limits = client.get("/api/render-jobs/capabilities").json()
        assert limits["workers"] == limits["clientLimit"] == 5
        payload = _performance_csd_export_payload()
        payload["performanceExport"]["patch_definitions"][0]["graph"]["nodes"][0]["params"]["value"] = 1.25
        def submit(_):
            return client.post("/api/render-jobs?format=flac&sampleRate=48000&bits=16&bitrate=320&normalize=false",
                               headers={"X-Render-Client": "same-render-client"}, json=payload)
        with ThreadPoolExecutor(6) as pool:
            responses = list(pool.map(submit, range(6)))
        assert sorted(r.status_code for r in responses) == [202] * 5 + [429]
        manager = client.app.state.render_jobs
        jobs = [manager.jobs[r.json()["id"]] for r in responses if r.status_code == 202]
        for _ in range(300):
            if all(j.state["status"] == "awaiting_confirmation" for j in jobs):
                break
            time.sleep(.1)
        assert all(j.state["status"] == "awaiting_confirmation" for j in jobs)
        with manager.lock:
            jobs[0].cancel()
        for _ in range(100):
            if jobs[0].finished:
                break
            time.sleep(.05)
        assert jobs[0].state["status"] == "cancelled"
        assert all(j.state["status"] == "awaiting_confirmation" for j in jobs[1:])
        assert submit(0).status_code == 202
    assert all(not j.directory.exists() and j.process.poll() is not None for j in jobs)


def test_gen_preview_boundaries(tmp_path, monkeypatch):
    from backend.app.services import gen_preview
    with _client(tmp_path) as client:
        def verify(**config):
            return client.post("/api/gen/verify", json={"config": config})
        for invalid in [dict(routineNumber=1), dict(routineNumber=19, rawArgsText="expr:1"),
                        dict(routineNumber=10, harmonicAmplitudes=["expr:1"]),
                        dict(samplePath="/tmp/bad"), dict(routineName="padsynth"),
                        dict(routineNumber=7, segments=[{"length": 1, "value": 1}] * 256)]:
            assert verify(**invalid).status_code == 422
        assert client.get("/api/assets/gen-audio/invalid/waveform").status_code in (404, 422)
        def timeout(*args):
            raise TimeoutError
        monkeypatch.setattr(gen_preview, "verify", timeout)
        assert verify(routineNumber=10).status_code == 504


def test_gen_verify_numeric_preview_is_bounded(tmp_path):
    import shutil

    if not shutil.which("csound"):
        pytest.skip("Requires Csound")
    with _client(tmp_path) as client:
        config = {
            "mode": "ftgenonce", "displayName": "Ramp", "routineNumber": 7,
            "tableNumber": 14, "tableSize": 4096, "normalize": False,
            "segments": [{"length": 4096, "value": 2}], "sampleAsset": None, "rawArgsText": "",
        }
        response = client.post("/api/gen/verify", json={"config": config, "resolution": 2})
        assert response.status_code == 200
        assert response.json()["buckets"] == [[0, 2047 / 2048], [1, 4095 / 2048]]
        assert client.post("/api/gen/verify", json={"config": config, "resolution": 2049}).status_code == 422


def test_embedded_instrument_recovery_is_atomic_revision_bound_and_idempotent(tmp_path):
    with _client(tmp_path) as client:
        unrelated = client.post("/api/patches", json={"name": "Kit", "graph": {}}).json()
        existing = client.get("/api/patches").json()
        definitions = [
            {"sourcePatchId": "kit", "name": "Kit", "instrumentType": "percussion", "graph": {}},
            {"sourcePatchId": "lead", "name": "Lead", "instrumentType": "invalid", "graph": {}},
        ]
        config = {"version": 22, "patchDefinitions": definitions,
                  "instruments": [{"patchId": d["sourcePatchId"]} for d in definitions]}
        saved = client.post("/api/performances", json={"name": "Restore", "config": config}).json()
        path = "/api/performances/" + saved["id"]
        restore = path + "/restore-instruments"
        params = {"expected_updated_at": saved["updated_at"]}
        assert client.post(restore, params=params).status_code == 422
        assert client.get("/api/patches").json() == existing

        definitions[1]["instrumentType"] = "melody"
        updated = client.put(path, json={"config": config, **params}).json()
        assert client.post(restore, params=params).status_code == 409
        assert client.get("/api/patches").json() == existing
        params["expected_updated_at"] = updated["updated_at"]
        result = client.post(restore, params=params)
        assert result.status_code == 200, result.text
        mapping = result.json()
        assert mapping["kit"] != unrelated["id"]
        assert client.get("/api/patches/" + mapping["kit"]).json()["instrument_type"] == "percussion"
        assert client.get("/api/patches/" + mapping["lead"]).json()["name"] == "Lead"
        assert client.post(restore, params=params).json() == mapping
        assert len(client.get("/api/patches").json()) == len(existing) + 2
        assert client.get(path).json()["updated_at"] == updated["updated_at"]


def test_coordinated_mapping_cannot_replace_a_newer_sequencer_or_arpeggiator(tmp_path, monkeypatch):
    from backend.tests.csound_test_support import load_patch_fixture
    with _client(tmp_path) as client:
        patch = client.post("/api/patches", json=load_patch_fixture("performance_controller_midi").model_dump(mode="json")).json()
        session = client.post("/api/sessions", json={"instruments": [
            {"id": "one", "patch_id": patch["id"], "midi_channel": 1, "performance_controller_midi_ccs": {"setting": 21}}
        ]}).json()["session_id"]
        prefix = f"/api/sessions/{session}"
        path = prefix + "/sequencer/config"
        controller = prefix + "/instruments/one/performance-controllers"
        def music(bpm):
            return _sequencer_config([{"track_id": "lead", "midi_channel": 1,
                                       "pads": [{"pad_index": 0, "steps": [60, 62, None, 65]}]}], tempo_bpm=bpm)
        first = client.put(path, json=music(120)).json()["configuration_generation"]
        latest = client.put(path, json=music(137)).json()["configuration_generation"]
        before = client.get(controller).json()
        winner = client.get(path).json()
        assert winner["generation"] == latest
        def remap(generation):
            return client.patch(controller, json={"midi_ccs": {"setting": 25}, "revisions": before["revisions"],
                                "sequencer_config": {**music(120), "expected_generation": generation}})
        with monkeypatch.context() as guard:
            guard.setattr(client.app.state.container.session_service._preparation, "prepare",
                          lambda *_: pytest.fail("Stale requests must fail before preparation."))
            assert remap(first).status_code == 409
            assert client.get(path).json() == winner
            arp = client.put(prefix + "/arpeggiators/config?include_generation=true",
                             json={"arpeggiators": [], "tempo_bpm": 137}).json()
            assert remap(latest).status_code == 409
            assert client.get(controller).json() == before
        changed = remap(arp["configuration_generation"])
        assert changed.status_code == 200, changed.text
        assert changed.json()["configuration_generation"] == client.get(path).json()["generation"]
        assert changed.json()["midi_ccs"] == {"setting": 25}


@pytest.mark.parametrize(("always_on", "values", "ccs", "bad_node"), [
    (False, {}, {}, None),
    (False, {"tone": 0.75}, {"tone": 21}, None),
    (False, {"missing": 0.25}, {}, "missing"),
    (False, {"tone": 1.25}, {}, "tone"),
    (False, {"steps": 1.5}, {}, "steps"),
    (False, {"switch": 0.5}, {}, "switch"),
    (False, {}, {"removed": 15}, "removed"),
    (True, {"tone": 0.5}, {}, None),
    (True, {}, {"tone": 12}, "tone"),
])
def test_performance_preflight_resolves_controller_owner_before_session_creation(
    tmp_path, always_on, values, ccs, bad_node,
):
    patch = _always_on_effect_patch_payload() if always_on else _audio_source_patch_payload()
    for key, kind in [("tone", "float"), ("steps", "integer"), ("switch", "bool")]:
        patch["graph"]["nodes"].append({"id": key, "opcode": "perf_controller",
            "position": {"x": 4, "y": 8}, "params": {"controller_type": kind, "min": 0,
                "max": 4 if key == "steps" else 1, "default": 0}})
    with _client(tmp_path) as client:
        patch_id = client.post("/api/patches", json=patch).json()["id"]
        instrument = dict(id="second", patchId=patch_id, midiChannel=0 if always_on else 2,
                          performanceControllerValues=values, performanceControllerMidiCCs=ccs)
        first = dict(id="first", patchId=patch_id, midiChannel=0 if always_on else 1)
        graph = {"routes": [], "masterId": "$master"}
        config = {"version": 40 if always_on and ccs else 22, "instruments": [first, instrument], "audioGraph": graph}
        # Saving a repairable project must still work if a patch changed in another tab.
        draft = client.post("/api/performances", json={"name": "Repair", "config": config})
        assert draft.status_code == 201, draft.text
        proposal = client.post("/api/performances/validate", json={"config": config})
        runtime = {"audio_graph": graph, "instruments": [
            dict(id=row["id"], patch_id=patch_id, midi_channel=row["midiChannel"],
                 performance_controller_values=row.get("performanceControllerValues", {}),
                 performance_controller_midi_ccs=row.get("performanceControllerMidiCCs", {}))
            for row in (first, instrument)
        ]}
        checked = client.post("/api/sessions/validate-instruments", json=runtime)
        created = client.post("/api/sessions", json=runtime)
        if bad_node:
            for response in (proposal, checked, created):
                assert response.status_code == 422, response.text
                detail = response.json()["detail"]
                assert detail["assignment_id"] == "second"
                assert detail["stateChanged"] is False
                assert f"'{bad_node}'" in detail["diagnostics"][0]
            assert not client.get("/api/sessions").json()
        else:
            assert proposal.json()["valid"], proposal.text
            assert checked.json()["valid"], checked.text
            assert created.status_code == 201, created.text
            assert created.json()["instruments"][1]["performance_controller_values"] == values


@pytest.mark.parametrize("explicit", [False, True])
def test_one_patch_read_per_distinct_id_per_rack_operation(tmp_path, explicit):
    from sqlalchemy import event
    from backend.tests.csound_test_support import load_patch_fixture

    with _client(tmp_path) as client:
        patch = load_patch_fixture("performance_controller_midi").model_dump(mode="json", by_alias=True)
        patch_id = client.post("/api/patches", json=patch).json()["id"]
        other = client.post("/api/patches", json={**patch, "name": "Second"}).json()["id"]
        rows = [dict(id=f"part-{i}", patch_id=patch_id, midi_channel=i,
                     performance_controller_values={"setting": i / 16},
                     performance_controller_midi_ccs={"setting": i}) for i in range(1, 17)]
        reads = []
        engine = client.app.state.container.database.engine

        def collect(_conn, _cursor, statement, *_rest):
            if "FROM patches" in statement:
                reads.append(statement)

        event.listen(engine, "before_cursor_execute", collect)
        try:
            for count, distinct in ((1, 1), (4, 1), (16, 1), (16, 2)):
                if distinct == 2:
                    rows[-1]["patch_id"] = other
                body = {"instruments": rows[:count]}
                if explicit:
                    body["audio_graph"] = {"routes": [], "masterId": "$master"}
                for endpoint in ("sessions/validate-instruments", "sessions"):
                    reads.clear()
                    response = client.post("/api/" + endpoint, json=body)
                    assert response.is_success, response.text
                    assert len(reads) == distinct
                    instruments = response.json()["instruments"]
                    assert [item["performance_controller_values"] for item in instruments] == [
                        row["performance_controller_values"] for row in rows[:count]]
                    if endpoint == "sessions":
                        path = "/api/sessions/" + response.json()["session_id"]
                        reads.clear()
                        controls = client.get(path + "/performance-controllers").json()
                        assert len(reads) == distinct
                        assert controls[f"part-{count}"]["midi_ccs"] == {"setting": count}
                        client.delete(path)
        finally:
            event.remove(engine, "before_cursor_execute", collect)


def test_catalog_decodes_only_changed_graphs_across_transactions(tmp_path, monkeypatch):
    from backend.app.models.patch import PatchUpdateRequest
    from backend.app.services.patch_service import PatchService
    from backend.app.storage.repositories.patch_repository import PatchRepository

    with _client(tmp_path) as client:
        container = client.app.state.container
        payloads = [_audio_source_patch_payload(name=f"Voice {i}") for i in range(4)]
        ids = [client.post("/api/patches", json=body).json()["id"] for body in payloads]
        original = PatchRepository._to_document
        decoded = []

        def count(row):
            decoded.append(row.id)
            return original(row)

        monkeypatch.setattr(PatchRepository, "_to_document", staticmethod(count))
        first = client.get("/api/patches").json()
        assert sorted(decoded) == sorted(ids)
        decoded.clear()
        assert client.get("/api/patches").json() == first
        assert decoded == []
        other_writer = PatchService(PatchRepository(container.database.session), gen_asset_service=container.gen_asset_service)
        graph = payloads[0]["graph"]
        graph["nodes"].append({"id": "tone", "opcode": "perf_controller", "params": {"min": 0, "max": 2},
                               "position": {"x": 5, "y": 0}})
        saved = other_writer.update_patch(ids[0], PatchUpdateRequest(name="Revised", graph=graph, is_template=True))
        assert client.delete("/api/patches/" + ids[-1]).status_code == 204
        assert client.delete("/api/patches/" + ids[-1]).status_code == 404
        assert client.get("/api/patches/" + ids[-1]).status_code == 404
        new_id = client.post("/api/patches", json=_audio_source_patch_payload(name="New")).json()["id"]
        decoded.clear()
        result = client.get("/api/patches").json()
        assert sorted(decoded) == sorted([ids[0], new_id])
        assert [item["id"] for item in result][:2] == [new_id, ids[0]]
        assert ids[-1] not in {item["id"] for item in result}
        assert result[1]["performance_controllers"] == saved.model_dump(mode="json")["performance_controllers"]
        assert result[1]["is_template"] and result[1]["name"] == "Revised"
        assert result[1]["audio_outlet_names"] == first[-1]["audio_outlet_names"]
        decoded.clear()
        assert client.get("/api/patches").json() == result
        assert decoded == []


def test_compile_draft_does_not_allocate_library_or_runtime_and_obeys_engine(tmp_path, monkeypatch):
    from backend.tests.csound_test_support import load_patch_fixture
    from sqlalchemy import event

    patch = load_patch_fixture("performance_controller_midi").model_dump(mode="json", by_alias=True)
    patch["name"] = "P" * 128
    with _client(tmp_path) as client:
        container = client.app.state.container
        sql_writes = []

        def collect(_conn, _cursor, statement, *_rest):
            if statement.lstrip().upper().startswith(("INSERT", "DELETE", "UPDATE")):
                sql_writes.append(statement)

        def reject_session(*_args, **_kwargs):
            pytest.fail("Compile must never allocate a runtime")

        monkeypatch.setattr(container.session_service, "create_session", reject_session)
        event.listen(container.database.engine, "before_cursor_execute", collect)
        try:
            checked = client.post("/api/patches/compile", json={
                "patch": patch, "engine_config": {"sr": 44100, "ksmps": 49, "control_rate": 900}})
            assert checked.status_code == 200, checked.text
            compiled = checked.json()
            assert "44100" in compiled["orc"] and "ksmps = 49" in compiled["orc"]
            assert "setting" in compiled["manifest"]["performanceControllers"]["rack-1"]
            patch["graph"]["nodes"][0]["opcode"] = "invalid_draft_opcode"
            failed = client.post("/api/patches/compile", json={"patch": patch})
            assert failed.status_code == 422, failed.text
            assert "invalid_draft_opcode" in str(failed.json()["detail"])
            assert not sql_writes
            assert client.get("/api/patches").json() == client.get("/api/sessions").json() == []
        finally:
            event.remove(container.database.engine, "before_cursor_execute", collect)


def test_conditional_patch_write_rejects_a_loser_even_after_preflight(tmp_path):
    with _client(tmp_path) as client:
        payload = _audio_source_patch_payload()
        initial = client.post("/api/patches", json=payload).json()
        url = "/api/patches/" + initial["id"]
        assert client.post("/api/patches/compile", json={"patch": payload}).status_code == 200
        token = {"expected_updated_at": initial["updated_at"]}
        winner = client.put(url, json={**token, "name": "Winning edit", "instrument_type": "percussion"})
        assert winner.status_code == 200
        loser = client.put(url, json={**payload, **token})
        assert loser.status_code == 409
        assert client.get(url).json() == winner.json()
        assert client.get("/api/patches").json()[0]["instrument_type"] == "percussion"
        assert client.put(url, json={"description": "Older client"}).status_code == 200


def test_host_bridge_rejects_unsupported_versions_malformed_data_and_wrong_inventory(tmp_path):
    with _client(tmp_path, host_midi_token="bridge-test") as client:
        with client.websocket_connect("/ws/host-midi", headers={"authorization": "Bearer bridge-test"}) as ws:
            register = {"type": "register_host", "host_id": "here", "protocol_version": 1}
            ws.send_json({**register, "protocol_version": 2})
            assert ws.receive_json()["type"] == "engine_error"
            ws.send_json(register)
            assert ws.receive_json()["type"] == "host_registered"
            device = {"id": "bridge:7", "name": "Keys", "selector": "port-7", "host_id": "here",
                      "backend": "host_bridge", "timestamp_quality": "authoritative"}
            ws.send_json({"type": "device_inventory", "devices": [device]})
            assert ws.receive_json()["device_count"] == 1
            for data in ([0xF8], [0x80, -1, 0], [0x90, 1, 128], [0xC0, 1, 1], [0x90, True, 1]):
                ws.send_json({"type": "midi_events", "events": [{"device_id": "bridge:7", "midi": data}]})
                assert ws.receive_json()["type"] == "engine_error"
            ws.send_json({"type": "device_inventory", "devices": [{**device, "host_id": "elsewhere", "name": "Bad"}]})
            assert ws.receive_json()["type"] == "engine_error"
            assert [d["name"] for d in client.get("/api/midi/inputs").json() if d["id"] == "bridge:7"] == ["Keys"]


def test_native_connection_identity_survives_patch_round_trip(tmp_path):
    with _client(tmp_path) as client:
        body = _audio_source_patch_payload()
        body["graph"]["connections"][0]["id"] = "left-wire"
        saved = client.post("/api/patches", json=body)
        saved.raise_for_status()
        route = "/api/patches/" + saved.json()["id"]
        client.put(route, json={"name": "Renamed"}).raise_for_status()
        assert client.get(route).json()["graph"]["connections"] == body["graph"]["connections"]
        body["graph"]["connections"][0]["id"] = "invalid\nid"
        assert client.put(route, json={"graph": body["graph"]}).status_code == 422


def test_mixer_song_pause_stop_and_delayed_send(tmp_path, monkeypatch):
    from backend.app.models.audio import AudioGraph, MixerSend, MixerState
    from backend.tests.session_parallel_support import create_session
    from backend.tests.test_mixer_audio import effect, route, source

    with _client(tmp_path) as client:
        monkeypatch.setenv("VISUALCSOUND_FORCE_MOCK_ENGINE", "false")
        targets = [source(direct=False, ksmps=256), effect(ksmps=256)]
        graph = AudioGraph(routes=[route("dry", "source"), route("wet", "source", "effect", kind="send"),
                                   route("return", "effect", target_port="right")])
        mixer = MixerState(sends={"wet": MixerSend(gainDb=-18, gainCC=21)})
        identity = create_session(client, ksmps=256, inputs=(targets, graph, mixer))
        base = f"/api/sessions/{identity}"
        runtime = client.app.state.container.session_service._sessions[identity]
        transport = base + "/sequencer/device-transport"
        # Two eight-bar pads. The first is empty, then the send rises to unity at bar 16.
        config = {"timing": {"tempo_bpm": 120}, "playback_end_step": 512, "controller_tracks": [{
            "track_id": "fade", "controller_number": 21, "controller_mode": "step", "reset_value": 0,
            "target_channels": [16], "length_beats": 32, "no_startup_reset": True,
            "timing": {"steps_per_beat": 1, "beat_unit": "meter"},
            "pad_loop_enabled": True, "pad_loop_sequence": [0, 1], "pad_loop_repeat": True,
            "pads": [{"pad_index": 0, "length_beats": 32, "steps": []},
                     {"pad_index": 1, "length_beats": 32, "steps": list(range(88, 117))}]}]}

        def command(action, **extra):
            result = client.post(transport, json={"action": action, "arranger": True, **extra})
            assert result.is_success, result.text

        def tick(index, sample):
            runtime.sequencer.advance_render_block(sample_rate=48000, ksmps=256, block_start_sample=sample)

        def positions(blocks=2):
            runtime.worker.render_blocks(block_count=blocks, target_sample_rate=48000, before_block=tick)
            result = client.get(base + "/mixer").json()
            assert result["mixer"]["sends"]["wet"]["gainDb"] == -18
            return result["automation"]["controls"]

        blocks_per_bar = 375  # 48 kHz, two seconds per bar
        command("play", config=config)
        for _ in range(8):
            assert positions(blocks_per_bar) == []
        moved = positions()
        assert -18 < moved[0]["value"] < 0
        command("pause")
        assert positions() == moved
        command("play", position_step=256, config=config)
        assert positions() == moved
        assert positions(7 * blocks_per_bar) == [{"id": "wet", "parameter": "send", "value": 0}]
        command("stop", reset_position_subunit=0)
        assert positions() == []
        command("play", position_step=0, config=config)
        assert positions() == []


def test_dx7_sysex_and_library_roundtrip(tmp_path):
    from base64 import b64encode
    from backend.app.models.dx7 import INIT_VOICE, VOICE_MAX, read_sysex

    url = "/api/opcodes/fm_dx7"
    banks = url + "/banks"
    with _client(tmp_path) as client:
        programs = [INIT_VOICE] * 31 + [bytes(VOICE_MAX)]
        voices = [b64encode(v).decode() for v in programs]
        single = client.post(url + "/sysex", json={"voices": voices[-1:]})
        assert read_sysex(single.content) == programs[-1:]
        for invalid in [[], voices[:2], ["!" * 208], voices + voices]:
            assert client.post(url + "/sysex", json={"voices": invalid}).status_code == 422
        raw = client.post(url + "/sysex", json={"voices": voices}).content
        assert read_sysex(raw) == programs
        payload = {"name": "My Keys", "data": b64encode(raw).decode()}
        for bad in [dict(name=" "), dict(name="../voices"), dict(data=b64encode(single.content).decode())]:
            assert client.post(banks, json=payload | bad).status_code == 422
        saved = client.post(banks, json=payload)
        assert saved.status_code == 201, saved.text
        path = banks + "/" + saved.json()["id"]
        assert client.post(banks, json=payload | {"name": "MY KEYS"}).status_code == 409
        assert client.get(path).json()["data"] == payload["data"]
        renamed = client.put(path + "?revision=1", json=payload | {"name": "Stage"})
        assert renamed.json()["revision"] == 2
        assert client.put(path + "?revision=1", json=payload).status_code == 409
        assert client.delete(path + "?revision=1").status_code == 409
        [summary] = client.get(banks).json()
        assert summary["name"] == "Stage" and "data" not in summary
        assert client.delete(path + "?revision=2").status_code == 204
        assert client.get(path).status_code == 404


def test_dx7_rack_preview_is_scoped_and_reversible(tmp_path, monkeypatch):
    from base64 import b64encode
    from backend.app.models.dx7 import INIT_VOICE
    from backend.app.services.compiler_fm6 import preview_channel
    from backend.tests.csound_test_support import load_patch_fixture

    with _client(tmp_path) as client:
        patch = load_patch_fixture("dx7")
        saved = client.post("/api/patches", json={"name": patch.name, "graph": patch.graph.model_dump(mode="json")}).json()
        rack = [{"id": key, "patch_id": saved["id"], "midi_channel": channel} for channel, key in enumerate(("a", "b"), 1)]
        identity = client.post("/api/sessions", json={"instruments": rack}).json()["session_id"]
        base = "/api/sessions/" + identity
        url = base + "/instruments/a/dx7-preview"
        assert client.patch(url, json={"voice": None}).status_code == 409
        assert client.post(base + "/start").status_code == 200
        writes = []
        worker = client.app.state.container.session_service._sessions[identity].worker
        monkeypatch.setattr(worker, "queue_control_channels", writes.append)
        assert client.patch(url, json={"voice": "!" * 208}).status_code == 422
        assert client.patch(base + "/instruments/other/dx7-preview", json={"voice": None}).status_code == 404
        assert client.patch(url, json={"voice": b64encode(INIT_VOICE).decode()}).status_code == 204
        flag = preview_channel("a", "", "dx7_active")
        assert len(writes) == 1 and len(writes[0]) == 146 and writes[0][flag] == 1
        assert preview_channel("b", "", "dx7_active") not in writes[0]
        assert client.patch(url, json={"voice": None}).status_code == 204
        assert writes[-1] == {flag: 0}
        assert client.get("/api/patches/" + saved["id"]).json()["graph"] == saved["graph"]


def test_continuous_controller_channel_snapshot_and_follow_mixer(tmp_path):
    from backend.tests.csound_test_support import load_patch_fixture

    with _client(tmp_path) as client:
        def create(name):
            patch = load_patch_fixture(name)
            req = patch.model_dump(mode='json', exclude={'id', 'created_at', 'updated_at'})
            return client.post('/api/patches', json=req).json()['id']

        effect = create('autopanner')
        payload = dict(instruments=[dict(id='fx', patch_id=effect, midi_channel=0,
                                         performance_controller_midi_ccs={'ap_3d': 21})],
                       audio_graph={'routes': [], 'masterId': '$master', 'insertOwners': {}})
        session = client.post('/api/sessions', json=payload)
        assert session.status_code == 201, session.text
        base = '/api/sessions/' + session.json()['session_id']
        url = base + '/instruments/fx/performance-controllers'
        before = client.get(url).json()
        assert before['resolved_controller_channel'] == 16
        assert client.put(base + '/mixer', json={'midiChannel': 11}).status_code == 200
        now = client.get(url).json()
        assert now['resolved_controller_channel'] == 11
        assert client.patch(url, json={'controller_midi_channel': 3, 'channel_revision': before['channel_revision']}).status_code == 409
        for choice, expected in [(3, 3), ('off', 0), ('auto', 11)]:
            response = client.patch(url, json={'controller_midi_channel': choice, 'channel_revision': now['channel_revision']})
            assert response.status_code == 200, response.text
            now = response.json()
            assert now['resolved_controller_channel'] == expected
            assert now['midi_ccs'] == {'ap_3d': 21}
        for bad in [0, 17, True, 2.5, "5"]:
            assert client.patch(url, json={'controller_midi_channel': bad}).status_code == 422

        from backend.tests.test_instrument_automation import automation_wire

        def music(channel, enabled=True):
            data = automation_wire()
            data["controller_tracks"][0].update(
                target_channels=[channel], enabled=enabled,
                automation_target={"instrument_id": "fx", "controller_node_ids": ["ap_3d"]},
            )
            return data

        path = base + "/sequencer/config"
        config = client.put(path, json=music(11))
        assert config.status_code == 200, config.text
        started = client.post(base + "/start")
        assert started.status_code == 200, started.text
        assert client.patch(url, json={"controller_midi_channel": 5}).status_code == 422
        assert client.patch(url, json={"controller_midi_channel": 5, "sequencer_config": music(11)}).status_code == 422
        assert client.get(url).json()["resolved_controller_channel"] == 11
        transport = base + "/sequencer/device-transport"
        assert client.post(transport, json={"action": "play", "arranger": True}).status_code == 200
        for choice, channel in [(5, 5), ("off", 5), ("auto", 11)]:
            snapshot = client.get(path).json()
            update = client.patch(url, json={
                "controller_midi_channel": choice, "channel_revision": client.get(url).json()["channel_revision"],
                "sequencer_config": {**music(channel, choice != "off"), "expected_generation": snapshot["generation"]},
            })
            assert update.status_code == 200, update.text
            assert update.json()["configuration_generation"] > snapshot["generation"]
            assert client.get(path).json()["config"]["controller_tracks"][0]["target_channels"] == [channel]
            status = client.get(base + "/sequencer/status").json()
            assert status["controller_tracks"][0]["enabled"] == (choice != "off")
            if choice == "off":
                client.post(transport, json={"action": "stop", "arranger": True}).raise_for_status()
                restarted = client.post(transport, json={"action": "play", "arranger": True})
                assert not restarted.json()["controller_tracks"][0]["enabled"]
        moved = client.put(base + "/mixer", json={"midiChannel": 8})
        assert moved.status_code == 200, moved.text
        latest = client.get(path).json()
        assert moved.json()["configuration_generation"] == latest["generation"]
        assert latest["config"]["controller_tracks"][0]["target_channels"] == [8]
        assert client.get(url).json()["resolved_controller_channel"] == 8
        assert client.post(base + "/stop").status_code == 200


@pytest.mark.parametrize("choice", ["auto", 9, "off"])
def test_continuous_midi_storage_and_bundle_roundtrip(tmp_path, choice):
    from backend.app.models.export import ExportedPatchDefinition
    from backend.tests.csound_test_support import load_patch_fixture

    effect = load_patch_fixture("autopanner")
    payload = _performance_csd_export_payload()["performanceExport"]
    payload["patch_definitions"] = [
        ExportedPatchDefinition(sourcePatchId=effect.id, **effect.model_dump(exclude={"id"})).model_dump(
            mode="json", by_alias=True)]
    binding = {"id": "fx", "patchId": effect.id, "midiChannel": 0, "performanceControllerMidiCCs": {"ap_3d": 21}}
    if choice != "auto":
        binding["controllerMidiChannel"] = choice
    config = {"version": 40, "instruments": [binding], "sequencer": {}}
    payload["performance"]["config"] = config
    with _client(tmp_path) as client:
        old = client.post("/api/performances", json={"name": "Old", "config": {**config, "version": 39}})
        assert old.status_code == 422
        saved = client.post("/api/performances", json={"name": "Orbit", "config": config})
        assert saved.status_code == 201, saved.text
        assert saved.json()["config"]["instruments"] == [binding]
        exported = client.post("/api/bundles/export/performance", json=payload)
        assert exported.status_code == 200, exported.text
        imported = client.post("/api/bundles/import/expand", content=exported.content,
            headers={"Content-Type": "application/octet-stream", "X-File-Name": "orbit.orch.json"})
        assert imported.status_code == 200, imported.text
        restored = imported.json()["performance"]["config"]
        assert restored["version"] == 40
        assert restored["instruments"] == [binding]


def test_parallel_soundfont_workers_load_managed_bank_and_match_single_pcm(tmp_path, monkeypatch):
    import numpy as np
    from backend.tests.session_parallel_support import create_session, options, unpinned_test_workers
    from backend.tests.soundfont_support import bank_inputs, tone_bank

    unpinned_test_workers(monkeypatch)
    traces = {}
    for mode in ("single", "parallel"):
        with _client(tmp_path / mode, renderer_options=options(mode)) as client:
            monkeypatch.setenv("VISUALCSOUND_FORCE_MOCK_ENGINE", "false")
            response = client.post("/api/assets/gen-audio", headers={"X-File-Name": "tone.sf2"}, content=tone_bank())
            assert response.is_success, response.text
            sid = create_session(client, inputs=bank_inputs(response.json()))
            if mode == "parallel":
                assert client.get(f"/api/sessions/{sid}").json()["renderer"]["selected"] == mode
            with client.websocket_connect(f"/ws/sessions/{sid}/browser-clock") as socket:
                socket.send_json({"type": "claim_controller", "audio_context_sample_rate": 48000,
                    "queue_low_water_frames": 1024, "queue_high_water_frames": 2048, "max_blocks_per_request": 64})
                assert socket.receive_json()["type"] == "stream_config"
                frames = []
                for channel in (1, 2):
                    socket.send_json({"type": "manual_midi", "midi": {
                        "type": "note_on", "channel": channel, "note": 60, "velocity": 100}})
                    socket.send_json({"type": "request_render", "block_count": 64})
                    assert socket.receive_json()["type"] == "render_chunk"
                    frames.append(socket.receive_bytes())
                traces[mode] = b"".join(frames)
            assert client.delete(f"/api/sessions/{sid}").status_code == 204
    assert np.max(np.abs(np.frombuffer(traces["single"], dtype="<f4"))) > .0001
    assert traces["single"] == traces["parallel"]

def test_singer_dormant_data_and_invalid_updates_are_atomic(tmp_path):
    config = json.loads((Path(__file__).parent / "fixtures/singer/contract.json").read_text())["config"]
    with _client(tmp_path) as client:
        saved = client.post("/api/performances", json={"name": "Dormant voice", "config": config})
        assert saved.status_code == 201, saved.text
        endpoint = f"/api/performances/{saved.json()['id']}"
        before = client.get(endpoint).json()["config"]
        assert before["singerTakes"] == config["singerTakes"]
        assert before["instruments"][0]["singer"] == config["instruments"][0]["singer"]
        assert client.put(endpoint, json={"config": {**config, "version": 40}}).status_code == 422
        recovery = dict(version=23, sequencer=config["sequencer"], sequencerInstruments=config["instruments"],
                        singerTakes=config["singerTakes"])
        assert client.put("/api/app-state", json={"state": recovery}).status_code == 200
        assert client.put("/api/app-state", json={"state": {**recovery, "version": 22}}).status_code == 422
        config["sequencer"]["scoreTracks"][0]["pads"][0]["vocals"]["silentNoteIds"] = ["n1"]
        assert client.put(endpoint, json={"config": config}).status_code == 422
        assert client.put("/api/app-state", json={"state": recovery}).status_code == 422
        assert client.get(endpoint).json()["config"] == before


def test_singer_spline_anchors_round_trip_without_expansion(tmp_path):
    config = json.loads((Path(__file__).parent / "fixtures/singer/contract.json").read_text())["config"]
    row = config["sequencer"]["scoreTracks"][0]["pads"][0]["vocals"]["expression"][0]
    row.update(dynamicsDb=[[0, -12], [5000, 0], [10000, -12]], splines=["dynamicsDb"])
    with _client(tmp_path) as client:
        response = client.post("/api/performances", json={"name": "Crescendo", "config": config})
        assert response.status_code == 201, response.text
        endpoint = f"/api/performances/{response.json()['id']}"
        for invalid in [[], ["pitchCents", "pitchCents"], ["tension"], ["vibrato"], [None], "dynamicsDb"]:
            row["splines"] = invalid
            assert client.put(endpoint, json={"config": config}).status_code == 422
        row["splines"] = ["dynamicsDb"]
        saved = client.get(endpoint).json()["config"]
        assert saved["sequencer"]["scoreTracks"][0]["pads"][0]["vocals"]["expression"] == [row]


def test_singer_phrase_expression_validates_shared_ownership_and_keeps_sparse_points(tmp_path):
    config = json.loads((Path(__file__).parent / "fixtures/singer/contract.json").read_text())["config"]
    vocals = config["sequencer"]["scoreTracks"][0]["pads"][0]["vocals"]
    curve = dict(noteIds=["n1", "n2"], control="dynamicsDb", points=[[0, -12], [5000, 3], [10000, -6]])
    vocals["phraseExpression"] = [curve, dict(curve, control="pitchCents")]
    with _client(tmp_path) as client:
        saved = client.post("/api/performances", json={"name": "Swell", "config": config})
        assert saved.status_code == 201, saved.text
        endpoint = f"/api/performances/{saved.json()['id']}"
        for invalid in [
            [curve, dict(curve, noteIds=["n2"])], [dict(curve, noteIds=[])], [dict(curve, noteIds=["n3"])],
            [dict(curve, noteIds=["n1", "n1"])], [dict(curve, control="vibrato")], [dict(curve, points=[])],
            [dict(curve, points=[[0, 13]])], [dict(curve, points=[[5000, 0], [5000, 1]])],
        ]:
            vocals["phraseExpression"] = invalid
            assert client.put(endpoint, json={"config": config}).status_code == 422
        result = client.get(endpoint).json()["config"]["sequencer"]["scoreTracks"][0]["pads"][0]["vocals"]
        assert result["phraseExpression"] == [curve, dict(curve, control="pitchCents")]


def test_singer_shared_note_positions_round_trip_and_reject_conflicts(tmp_path):
    config = json.loads((Path(__file__).parent / "fixtures/singer/contract.json").read_text())["config"]
    words = config["sequencer"]["scoreTracks"][0]["pads"][0]["vocals"]["words"]
    part = dict(id="part", text="noch", noteIds=["n1"], startPosition=3750)
    words.append(dict(id="next", text="noch", syllables=[part]))
    with _client(tmp_path) as client:
        response = client.post("/api/performances", json={"name": "Two words", "config": config})
        assert response.status_code == 201, response.text
        endpoint = f"/api/performances/{response.json()['id']}"
        for invalid in [0, -1, 2.5, 10000, True, None]:
            part["startPosition"] = invalid
            assert client.put(endpoint, json={"config": config}).status_code == 422
        part["startPosition"] = 3750
        saved = client.get(endpoint).json()["config"]
        assert saved["sequencer"]["scoreTracks"][0]["pads"][0]["vocals"]["words"] == words


@pytest.mark.parametrize("format_version", [41, 44])
def test_singer_native_bundle_preserves_dormant_clip_and_roster(tmp_path, format_version):
    fixture = json.loads((Path(__file__).parent / "fixtures/singer/contract.json").read_text())
    config = fixture["config"]
    vocal = fixture["clip"]["lanes"][0]["definitions"][0]["payload"]["vocals"]
    if format_version == 44:
        config["version"] = 44
        fixture["clip"]["version"] = 16
        layers = Path(__file__).parent / "fixtures/singer/expression.json"
        vocal["expressionOverrides"] = json.loads(layers.read_text().replace('"a"', '"n1"'))
    vocal["expression"][0]["splines"] = ["pitchCents"]
    vocal["phraseExpression"] = [dict(noteIds=["n1", "n2"], control="dynamicsDb", points=[[0, -9], [8000, 2]])]
    config["sequencer"]["clipArrangement"] = fixture["clip"]
    payload = _performance_csd_export_payload()["performanceExport"]
    config["instruments"][0]["patchId"] = payload["patch_definitions"][0]["sourcePatchId"]
    payload["performance"]["config"] = config
    with _client(tmp_path) as client:
        # Fixture has manifest entries but deliberately no local audio.
        assert client.post("/api/bundles/export/performance", json=payload).status_code == 400
        exported = client.post("/api/bundles/export/performance?editable_only=true", json=payload)
        assert exported.status_code == 200, exported.text
        response = client.post(
            "/api/bundles/import/expand",
            content=exported.content,
            headers={"Content-Type": "application/octet-stream", "X-File-Name": "singer.orch.json"},
        )
        assert response.status_code == 200, response.text
        restored = response.json()["performance"]["config"]
        assert restored["version"] == format_version
        assert restored["sequencer"] == config["sequencer"]
        assert "singerTakes" not in restored
        assert restored["instruments"][0]["singer"] == config["instruments"][0]["singer"]


def test_singer_reader_does_not_connect_even_with_a_mounted_socket(tmp_path, monkeypatch):
    monkeypatch.setenv("ORCHESTRON_SINGER_AUTHORING", "0")
    monkeypatch.setenv("ORCHESTRON_SINGER_SOCKET", str(tmp_path / "renderer.sock"))
    with _client(tmp_path) as client:
        assert client.get("/api/singer/status").json() == {"status": "disabled"}
        assert client.get("/api/singer/voices").json()["detail"]["code"] == "disabled"
        assert client.get("/api/runtime-config").status_code == 200


def test_singer_discovery_is_read_only_and_optional(tmp_path, monkeypatch):
    monkeypatch.delenv("ORCHESTRON_SINGER_SOCKET", raising=False)
    with _client(tmp_path) as client:
        assert client.get("/api/singer/status").json() == {"status": "disabled"}
        service = client.app.state.singer.client
        service.path = str(tmp_path / "absent.sock")
        assert client.get("/api/singer/status").json() == {"status": "unavailable"}
        monkeypatch.setattr(service, "_request", lambda *_: {"protocol": 2})
        assert client.get("/api/singer/status").json() == {"status": "protocol_mismatch"}
        monkeypatch.setattr(service, "_request", lambda *_: {
            "protocol": 1, "catalog": "missing_bank", "epoch": "a" * 32, "state": "idle", "token": "secret",
        })
        assert client.get("/api/singer/status").json() == {"status": "missing_bank", "busy": False}
        assert client.post("/api/singer/jobs", json={}).status_code == 404
        assert client.get("/api/runtime-config").status_code == 200


def test_score_on_singer_channel_reaches_arpeggiator(tmp_path):
    from backend.app.engine.singer_bus import SingerBus

    with _client(tmp_path) as client:
        sid = _create_running_session(client)
        runtime = client.app.state.container.session_service._sessions[sid]
        # Supply the Singer channel that the mock engine does not create.
        runtime.worker.singer_bus = SingerBus({2: 2}, 48000, 64, runtime.worker.lane_output)
        note = dict(id="n", pitch=60, start_ticks=0, duration_ticks=20160)
        config = dict(
            score_tracks=[dict(track_id="lead", midi_channel=2, pads=[dict(pad_index=0, notes=[note])])],
            arpeggiators=[
                dict(arpeggiator_id="arp", input_channel=2, target_channel=1, enabled=True, playback_mode="live")
            ],
        )
        response = client.post(f"/api/sessions/{sid}/sequencer/start", json={"config": config})
        assert response.status_code == 200, response.text
        runtime.sequencer.singer_bus = runtime.worker.singer_bus
        tempo = runtime.sequencer.advance_render_block(sample_rate=48000, ksmps=64, block_start_sample=0)
        runtime.midi_router.advance_render_block(
            block_start_sample=0, block_end_sample=64, sample_rate=48000, tempo_bpm=tempo
        )
        status = runtime.midi_router.status()[0]
        assert status.active_notes == [60], status


def test_singer_opcode_and_prepared_draft_are_session_scoped(tmp_path, monkeypatch):
    from backend.app.engine.singer_bus import SingerBus
    from backend.app.services import singer_playback
    from backend.tools.singer_playback_qualification import Signal, score

    monkeypatch.setattr(singer_playback, "SingerPreparation", Signal)
    monkeypatch.delenv("ORCHESTRON_SINGER_PLAYBACK", raising=False)
    with _client(tmp_path) as client:
        node = client.get("/api/opcodes/singer").json()
        assert [(p["id"], p["signal_type"], p["default"]) for p in node["inputs"]] == [
            ("kgain_db", "k", 0), ("kwidth", "k", 1)]
        assert [(p["id"], p["signal_type"]) for p in node["outputs"]] == [("aleft", "a"), ("aright", "a")]
        payload = json.loads((Path(__file__).parent / "fixtures/patches/solo_singer.patch.json").read_text())
        created = client.post("/api/patches", json=payload)
        assert created.status_code == 201, created.text
        patch = created.json()
        rack = [dict(id="source0", patch_id=patch["id"], midi_channel=1)]
        session = client.post("/api/sessions", json={"instruments": rack})
        assert session.status_code == 201, session.text
        sid = session.json()["session_id"]
        path = f"/api/sessions/{sid}"
        assert client.post(path + "/compile").status_code == 200
        assert client.post(path + "/start").status_code == 200
        runtime = client.app.state.container.session_service._sessions[sid]
        # Mock worker does not own native channels. Use the actual compiled bindings.
        bus = SingerBus.create(runtime.compile_artifact.csd, 48000, 32, runtime.worker.lane_output)
        assert bus is not None
        runtime.worker.singer_bus = bus
        url = path + "/sequencer/config"
        draft = {"score_tracks": [score("de").model_dump(mode="json")]}
        # Synthetic signal fixture intentionally has no service WAV metadata.
        client.app.state.container.session_service.singer_assets = None
        ready = client.put(url, json=draft)
        assert ready.status_code == 200, ready.text
        assert ready.json()["singer_playback"]["state"] == "ready"
        playback = runtime.singer_playback
        previous = runtime.sequencer._config
        from backend.app.services.singer_client import RendererError
        from backend.tests.test_singer_harmony import config as harmony_config

        with monkeypatch.context() as m:
            settings, _ = harmony_config()
            settings["harmony"]["reference"] = dict(trackId="bass", kind="score", patternId="empty", interpretation="bass")
            m.setattr(runtime.instruments[0], "singer", settings)
            guide = dict(track_id="bass", midi_channel=2, pads=[dict(pad_index=0, pattern_id="empty", notes=[])])
            failed = client.put(url, json={"score_tracks": [*draft["score_tracks"], guide]})
            assert failed.status_code == 422
            assert failed.json()["detail"].endswith("Choose a nonempty pattern.")
            assert runtime.sequencer._config is previous

        def reject(owner, plan):
            raise RendererError("short_note", index=2)

        track = draft["score_tracks"][0]
        track["track_name"] = "Lead Singer"
        track["pads"][0]["pattern_name"] = "Verse"
        with monkeypatch.context() as m:
            m.setattr(playback.service, "prepare", reject)
            failed = client.put(url, json=draft)
            assert failed.status_code == 422
            assert "Lead Singer · Verse · den · Note too short (short_note)" in failed.json()["detail"]
            assert runtime.sequencer._config is previous
        draft["score_tracks"][0]["pads"][0]["notes"][1]["start_ticks"] = 0
        assert client.put(url, json=draft).status_code == 422
        assert runtime.sequencer._config is previous and playback.status == "failed"
        assert client.post(path + "/stop").status_code == 200
        assert playback.closed and not playback.pages.thread.is_alive()


def test_singer_held_spelling_uses_existing_notes_and_reopens_offline(tmp_path, monkeypatch):
    from backend.app.services.singer_client import SingerClient
    from backend.app.services.singer_preparation import SingerPreparation
    from backend.tests.test_singer_assets import LocalSignal, VOICE
    from backend.app.models.singer import input_key

    rendered = []

    def fetch(self, work, *, allow_reattach):
        plan = work.body["plan"]
        assert work.body["inputKey"] == input_key(plan)
        rendered.append(plan)
        take = LocalSignal.prepare(self, "local", plan).result()
        return take.path, take.metadata

    notes = [dict(id=str(i), pitch=p, start_ticks=i * 10080, duration_ticks=10080)
             for i, p in enumerate([70, 68, 70, 68, 70])]
    words = [dict(id=w, text=w, syllables=[dict(id="s" + w, text=w, noteIds=ids)])
             for w, ids in zip(["Going", "on", "a", "walk"], [["0", "1"], ["2"], ["3"], ["4"]], strict=True)]
    pad = dict(pad_index=0, notes=notes, vocals=dict(version=1, language="en", words=words))
    track = dict(track_id="score", instrument_id="voice", pads=[pad])
    with _client(tmp_path) as client:
        payload = json.loads((Path(__file__).parent / "fixtures/patches/solo_singer.patch.json").read_text())
        patch = client.post("/api/patches", json=payload).json()
        body = dict(track=track, tempo=120, patch=patch["id"])
        url = "/api/singer/prepare"
        with monkeypatch.context() as m:
            m.setattr(SingerClient, "voices", lambda self: {"voices": [VOICE]})
            m.setattr(SingerClient, "pronounce", lambda self, request: {
                "syllables": [dict(word=i) for i in (0, 0, 1, 2, 3)]
            })
            m.setattr(SingerPreparation, "_fetch", fetch)
            response = client.post(url, json=body)
            assert response.status_code == 200, response.text
            pad["vocals"]["expression"] = [dict(noteId="0", tension=[[0, 0.8]])]
            review = client.post("/api/singer/review", json=dict(pad=pad, voice=VOICE["digest"]))
            assert review.json() == {"choices": []}
            assert client.post(url, json=body).json() == response.json()
            assert len(rendered) == 1
            assert [n["syllable"] for n in rendered[0]["notes"]] == [0, 1, 2, 3, 4]
            assert [n["start"] for n in rendered[0]["notes"]] == [19200 + i * 12000 for i in range(5)]
        monkeypatch.setenv("ORCHESTRON_SINGER_AUTHORING", "0")
        takes = dict(version=1, selections=[response.json()["phrases"][0]["selection"]])
        assert client.post(url, json=dict(body, takes=takes, saved_only=True)).json() == response.json()


def test_singer_prepare_reports_exact_held_note_and_word(tmp_path, monkeypatch):
    from concurrent.futures import Future
    from backend.app.services import singer_playback
    from backend.app.services.singer_client import RendererError
    from backend.tests.test_singer_assets import LocalSignal
    from backend.tools.singer_playback_qualification import score

    def reject(self, owner, plan):
        result = Future()
        result.set_exception(RendererError("short_syllable", index=len(plan["notes"]) - 1))
        return result

    monkeypatch.setattr(singer_playback, "SingerPreparation", LocalSignal)
    monkeypatch.setattr(LocalSignal, "prepare", reject)
    with _client(tmp_path) as client:
        payload = json.loads((Path(__file__).parent / "fixtures/patches/solo_singer.patch.json").read_text())
        patch = client.post("/api/patches", json=payload).json()
        track = score("en").model_dump(mode="json")
        track["track_name"] = "Lead"
        pad = track["pads"][0]
        pad["pattern_name"] = "Chorus"
        response = client.post("/api/singer/prepare", json=dict(track=track, tempo=120, patch=patch["id"]))
        assert response.status_code == 422
        assert response.json()["detail"] == dict(
            code="Lead · Chorus · sky · Syllable too short (short_syllable)", note=pad["notes"][-1]["id"]
        )


@pytest.mark.parametrize("language", ["en", "de"])
@pytest.mark.parametrize("count",[1,16])
def test_singer_score_authoring_and_offline_selection(tmp_path, monkeypatch, language, count):
    from backend.app.services import singer_playback
    from backend.tests.test_singer_assets import LocalSignal, VOICE
    from backend.tools.singer_playback_qualification import score

    monkeypatch.delenv("ORCHESTRON_SINGER_SOCKET", raising=False)
    with _client(tmp_path) as client:
        payload = json.loads((Path(__file__).parent / "fixtures/patches/solo_singer.patch.json").read_text())
        patch = client.post("/api/patches", json=payload).json()
        pin = {k: VOICE[k] for k in ("digest", "bankId", "adapterRevision", "version")}
        singer = {"version": 1, "voices": [pin],"count":count}
        track = score(language).model_dump(mode="json")
        rack = [dict(id=track["instrument_id"], patch_id=patch["id"], midi_channel=1, singer=singer)]
        session = client.post("/api/sessions", json={"instruments": rack}).json()
        assert client.get("/api/sessions/" + session["session_id"]).json()["instruments"][0]["singer"] == singer
        body = dict(patch=patch["id"], track=track, tempo=120, singer=singer)
        url = "/api/singer/prepare"
        assert client.post(url, json=body).status_code == 422
        with monkeypatch.context() as m:
            m.setattr(singer_playback, "SingerPreparation", LocalSignal)
            response = client.post(url, json=body)
            assert response.status_code == 200, response.text
            phrase = response.json()["phrases"][0]
            assert (phrase["members"], phrase["neural"]) == (count,min(count,4))
            selected = phrase["selection"]
            if count == 1:
                vocals = track["pads"][0]["vocals"]
                vocals["takeRevision"] = 2
                alternate = client.post(url, json=body).json()["phrases"][0]["selection"]
                assert alternate["inputKey"] != selected["inputKey"]
                vocals.pop("takeRevision")
                assert client.post(url, json=body).json()["phrases"][0]["selection"] == selected
            assert client.get("/api/singer/progress/unknown").json() == {"completed":0,"total":0}
            assert client.post(url,json=dict(body, singer=dict(singer,count=33))).status_code==422
        audio = "/api/singer/takes/" + selected["inputKey"] + "/" + selected["digest"]
        assert len(client.get(audio).content) == selected["size"] + 44
        monkeypatch.setenv("ORCHESTRON_SINGER_AUTHORING", "0")
        monkeypatch.setenv("ORCHESTRON_SINGER_SOCKET", str(tmp_path / "renderer.sock"))
        body["takes"] = dict(version=1, selections=[selected])
        assert client.post(url, json=body).json() == response.json()
        changed = dict(body, tempo=121)
        assert client.post(url, json=dict(changed, saved_only=True)).json()["phrases"] == []
        assert client.post(url, json=changed).status_code == 422
        root = client.app.state.container.session_service.singer_assets.root
        (root / f"{selected['inputKey']}-{selected['digest']}.wav").write_bytes(b"corrupt")
        assert client.get(audio).status_code == 404
        assert client.post(url, json=body).status_code == 422
        assert client.post(url, json=dict(body, path="/etc/passwd")).status_code == 422


def test_singer_discovery_preserves_private_voice_choices(tmp_path, monkeypatch):
    from singer.protocol import PROFILE
    from singer.ufr import VOICES, profile

    catalog = [PROFILE, *(profile(digest) for digest in VOICES)]
    with _client(tmp_path) as client:
        monkeypatch.setattr(client.app.state.singer.client, "voices", lambda: {"voices": catalog})
        voices = client.get("/api/singer/voices").json()["voices"]
        assert voices == catalog
        assert len({v["digest"] for v in voices}) == 7


def test_wguide1_opcode_and_midi_drone(tmp_path):
    with _client(tmp_path) as client:
        spec = client.get("/api/opcodes/wguide1").json()
        assert spec["category"] == "physical_modeling"
        assert spec["documentation_url"] == "https://csound.com/docs/manual/wguide1.html"
        assert [(port["id"], port["signal_type"], port["default"]) for port in spec["inputs"]] == [
            ("asig", "a", None), ("xfreq", "k", 220), ("kcutoff", "k", 10000), ("kfeedback", "k", 0.8)
        ]
        assert [(port["id"], port["signal_type"]) for port in spec["outputs"]] == [("aout", "a")]
        draft = {"name": "Swell", "instrument_type": "drones", "graph": {
            "nodes": [{"id": "air", "opcode": "noise"}, {"id": "loop", "opcode": "wguide1"},
                      {"id": "out", "opcode": "outleta", "params": {"sname": "left"}}],
            "connections": [
                {"from_node_id": "air", "from_port_id": "aout", "to_node_id": "loop", "to_port_id": "asig"},
                {"from_node_id": "loop", "from_port_id": "aout", "to_node_id": "out", "to_port_id": "asignal"},
            ],
        }}
        saved = client.post("/api/patches", json=draft)
        assert saved.status_code == 201, saved.text
        assert saved.json()["instrument_type"] == "drones"
        assert saved.json()["always_on"] is False
        artifact = client.post("/api/patches/compile", json={"patch": draft})
        assert artifact.status_code == 200, artifact.text
        assert " wguide1 a_air_aout_" in artifact.json()["orc"]


def test_singer_harmony_recovery_and_invalid_assignment(tmp_path):
    folder = Path(__file__).parent / "fixtures/singer"
    config = json.loads((folder / "contract.json").read_text())["config"]
    singer = config["instruments"][0]["singer"]
    singer["harmony"] = json.loads((folder / "harmony.json").read_text())["harmony"]
    # An unresolved identity stays repairable through save/recovery. Never bind by channel or name.
    singer["harmony"].update(voiceLeading="smooth", reference=dict(
        trackId="removed", patternId="pattern-a", kind="score", interpretation="bass",
    ))
    part = singer["harmony"]["parts"][1]
    part["voiceDigest"] = singer["voices"][0]["digest"]
    recovery = dict(version=23, sequencer=config["sequencer"], sequencerInstruments=config["instruments"])
    with _client(tmp_path) as client:
        saved = client.post("/api/performances", json=dict(name="Harmony", config=config))
        assert saved.status_code == 201, saved.text
        path = "/api/performances/" + saved.json()["id"]
        assert client.put("/api/app-state", json={"state": recovery}).status_code == 200
        before = client.get(path).json()["config"]
        assert before["instruments"][0]["singer"] == singer
        ref = singer["harmony"]["reference"]
        ref["padIndex"] = 0
        assert client.put(path, json={"config": config}).status_code == 422
        del ref["padIndex"]
        part["voiceDigest"] = "f" * 64
        assert client.put(path, json={"config": config}).status_code == 422
        assert client.put("/api/app-state", json={"state": recovery}).status_code == 422
        assert client.get(path).json()["config"] == before


def test_singer_preview_without_renderer_and_recovery_gate(tmp_path):
    from backend.tests.test_singer_harmony import config
    from backend.tests.test_singer_layers import held

    folder = Path(__file__).parent / "fixtures/singer"
    song = json.loads((folder / "contract.json").read_text())["config"]
    singer, _ = config(3)
    track = held()
    body = dict(track=track.model_dump(mode="json"), singer=singer, tempo=120, revision=7, transpose=[0, 2])
    path = "/api/singer/harmony/preview"
    with _client(tmp_path) as client:
        response = client.post(path, json=body)
        assert response.status_code == 200, response.text
        result = response.json()
        assert result["revision"] == 7 and not result["provisional"]
        spans = [s for s in result["spans"] if s["partId"] == "part-1"]
        assert [s["pitch"] for s in spans] == [64, 65, 67, 69]
        assert [s["soundingPitch"] for s in spans] == [66, 67, 69, 71]
        assert [s["end"] for s in spans] == [[1, 4], [1, 2], [3, 4], [1, 1]]
        assert result["lineupId"] == "lead" and result["transpose"] == [0, 2]
        assert len(result["spans"]) == 7 and spans[1]["locked"]
        lyrics = body["track"]["pads"][0]["vocals"]
        third = lyrics["harmonyEdits"]["edits"][0]["segments"][2]
        third["generatedPitch"] = 63
        assert client.post(path, json=body).status_code == 422  # Cannot be manual and generated.
        del third["pitch"]
        preview = client.post(path, json=body).json()
        kept = [s for s in preview["spans"] if s["partId"] == "part-1"][2]
        assert (kept["pitch"], kept["soundingPitch"], kept["manual"], kept["locked"]) == (63, 65, False, False)
        lyrics["words"] = []
        assert client.post(path, json=body).json()["provisional"]
        pad = song["sequencer"]["scoreTracks"][0]["pads"][0]
        edits = pad["vocals"]["harmonyEdits"] = lyrics["harmonyEdits"]
        for edit in edits["edits"]:
            edit["noteId"] = pad["notes"][0]["id"]
        doc = dict(version=23, sequencer=song["sequencer"], sequencerInstruments=song["instruments"])
        assert client.put("/api/app-state", json={"state": doc}).status_code == 422
        doc["version"] = 24
        response = client.put("/api/app-state", json={"state": doc})
        assert response.status_code == 200, response.text
        assert client.post("/api/performances", json=dict(name="Old", config=song)).status_code == 422
        song["version"] = 42
        response = client.post("/api/performances", json=dict(name="Edited", config=song))
        assert response.status_code == 201, response.text
        assert response.json()["config"]["sequencer"]["scoreTracks"][0]["pads"][0] == pad
        edits["version"] = 2
        assert client.put("/api/app-state", json={"state": doc}).status_code == 422
        members = json.loads((folder / "members.json").read_text())
        edits["edits"].extend(dict(e, noteId=pad["notes"][0]["id"]) for e in members)
        doc["version"] = 25
        assert client.put("/api/app-state", json={"state": doc}).status_code == 200
        assert client.post("/api/performances", json=dict(name="Too old", config=song)).status_code == 422
        song["version"] = 43
        assert client.post("/api/performances", json=dict(name="Members", config=song)).status_code == 201
        from backend.tests.test_singer_layers import member_track
        choir, _ = config(12, dedicated=[0, 1, 2])
        choir["mode"] = "doubled"
        body.update(track=member_track().model_dump(mode="json"), singer=choir)
        result = client.post(path, json=body).json()
        assert result["passes"] == [5]
        line = [s for s in result["spans"] if s.get("memberId") == "part-1-3"]
        assert [s["pitch"] for s in line] == [64, 71, 67]
        assert [s["end"] for s in line] == [[1, 3], [2, 3], [1, 1]]
        assert [s["soundingPitch"] for s in line] == [66, 73, 69]


def test_singer_part_expression_format_and_recovery(tmp_path):
    folder = Path(__file__).parent / "fixtures/singer"
    song = json.loads((folder / "contract.json").read_text())["config"]
    pad = song["sequencer"]["scoreTracks"][0]["pads"][0]
    data = json.loads((folder / "expression.json").read_text().replace('"a"', json.dumps(pad["notes"][0]["id"])))
    pad["vocals"]["expressionOverrides"] = data
    song["version"] = 43
    doc = dict(version=25, sequencer=song["sequencer"], sequencerInstruments=song["instruments"])
    with _client(tmp_path) as client:
        assert client.put("/api/app-state", json={"state": doc}).status_code == 422
        assert client.post("/api/performances", json=dict(name="Old", config=song)).status_code == 422
        song["version"], doc["version"] = 44, 26
        assert client.put("/api/app-state", json={"state": doc}).status_code == 200
        response = client.post("/api/performances", json=dict(name="Layers", config=song))
        assert response.status_code == 201, response.text
        assert response.json()["config"]["sequencer"]["scoreTracks"][0]["pads"][0] == pad
        data["version"] = 2
        assert client.put("/api/app-state", json={"state": doc}).status_code == 422
