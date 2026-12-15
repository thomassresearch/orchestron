from __future__ import annotations

import asyncio
from functools import partial
from concurrent.futures import ThreadPoolExecutor
import threading

from fastapi import HTTPException
import pytest

from backend.app.models.session import BrowserClockClaimControllerRequest
from backend.tests.api_test_support import _BrowserClockRenderDriver, _client, _create_running_session


def claim():
    return BrowserClockClaimControllerRequest(
        type="claim_controller",
        audio_context_sample_rate=48000,
        queue_low_water_frames=256,
        queue_high_water_frames=512,
        max_blocks_per_request=8,
    )


async def noop(*_):
    pass


def test_reconnected_controller_cancels_stop_waiting_on_lifecycle_lock(tmp_path):
    with _client(tmp_path) as client:
        session_id = _create_running_session(client)
        service = client.app.state.container.session_service
        runtime = service._sessions[session_id]

        async def scenario():
            await runtime.lifecycle_lock.acquire()
            stopping = asyncio.create_task(
                service._auto_stop_session_if_running(session_id, "browser_clock_controller_disconnect")
            )
            await asyncio.sleep(0)
            await service.claim_browser_clock_controller(session_id, "replacement", claim(), send_json=noop, close=noop)
            runtime.lifecycle_lock.release()
            await stopping
            assert runtime.worker.is_running
            assert service._connections.has_browser_controller(session_id)

        client.portal.call(scenario)


def test_deleting_session_rejects_controller_claim_during_close(tmp_path):
    with _client(tmp_path) as client:
        session_id = _create_running_session(client)
        service = client.app.state.container.session_service

        async def scenario():
            entered, release = asyncio.Event(), asyncio.Event()

            async def delayed_send(_):
                entered.set()
                await release.wait()

            await service.claim_browser_clock_controller(session_id, "old", claim(), send_json=delayed_send, close=noop)
            deleting = asyncio.create_task(service.delete_session(session_id))
            await entered.wait()
            try:
                with pytest.raises(HTTPException) as failure:
                    await service.claim_browser_clock_controller(session_id, "new", claim(), send_json=noop, close=noop)
                assert failure.value.status_code == 409
            finally:
                release.set()
                await deleting
            assert not service._connections.has_browser_controller(session_id)
            assert session_id not in service._sessions

        client.portal.call(scenario)


@pytest.mark.parametrize("work", ["compile", "patch-list", "performance-list"])
def test_library_and_compile_work_leave_audio_event_loop_available(tmp_path, monkeypatch, work):
    with _client(tmp_path) as client, ThreadPoolExecutor(max_workers=2) as requests:
        session_id = _create_running_session(client)
        container = client.app.state.container
        if work == "compile":
            client.post(f"/api/sessions/{session_id}/stop")
            service, method = container.compiler_service, "compile_patch_bundle"
            request = partial(client.post, f"/api/sessions/{session_id}/compile")
        elif work == "patch-list":
            service, method = container.patch_service, "list_patches"
            request = partial(client.get, "/api/patches")
        else:
            service, method = container.performance_service, "list_performances"
            request = partial(client.get, "/api/performances")
        original = getattr(service, method)
        entered, release = threading.Event(), threading.Event()

        def paused(*args, **kwargs):
            entered.set()
            assert release.wait(5)
            return original(*args, **kwargs)

        monkeypatch.setattr(service, method, paused)
        pending = requests.submit(request)
        assert entered.wait(5)
        try:
            status = requests.submit(client.get, f"/api/sessions/{session_id}/sequencer/status")
            assert status.result(timeout=2).status_code == 200
            assert not pending.done()
        finally:
            release.set()
        assert pending.result(timeout=5).status_code == 200


@pytest.mark.parametrize("control", ["mixer", "controller"])
def test_idle_rack_lookup_allows_other_session_to_render(tmp_path, monkeypatch, control):
    from backend.tests.csound_test_support import load_patch_fixture
    with _client(tmp_path) as client, ThreadPoolExecutor(2) as pool:
        playing = _create_running_session(client)
        patch = client.post("/api/patches", json=load_patch_fixture("performance_controller_midi").model_dump(mode="json", by_alias=True)).json()
        idle = client.post("/api/sessions", json={"audio_graph": {"masterId": "$master"},
            "instruments": [{"id": "one", "patch_id": patch["id"], "midi_channel": 1}]}).json()["session_id"]
        service = client.app.state.container.session_service
        original = service._patch_service.get_patch_document
        entered, release = threading.Event(), threading.Event()

        def lookup(patch_id):
            assert patch_id == patch["id"]
            entered.set()
            assert release.wait(5)
            return original(patch_id)

        monkeypatch.setattr(service._patch_service, "get_patch_document", lookup)
        path, data = ("mixer", {}) if control == "mixer" else ("instruments/one/performance-controllers", {"values": {"setting": 0.6}})
        with _BrowserClockRenderDriver(client, playing) as audio:
            pending = pool.submit(client.put, f"/api/sessions/{idle}/{path}", json=data)
            try:
                assert entered.wait(5)
                chunk = pool.submit(audio.pump_once).result(timeout=2)
                assert chunk["target_frame_count"] > 0 and not pending.done()
            finally:
                release.set()
            assert pending.result(timeout=5).status_code == 200


def test_failed_delete_can_be_retried_and_concurrent_deletes_wait(tmp_path, monkeypatch):
    with _client(tmp_path, session_max_active=1) as client:
        session_id = _create_running_session(client)
        service = client.app.state.container.session_service
        stop = service._stop_worker
        async def scenario():
            entered, release = asyncio.Event(), asyncio.Event()
            attempts = 0
            async def flaky(runtime):
                nonlocal attempts
                attempts += 1
                if attempts == 1:
                    raise RuntimeError("temporary stop failure")
                entered.set()
                await release.wait()
                return await stop(runtime)
            monkeypatch.setattr(service, "_stop_worker", flaky)
            with pytest.raises(RuntimeError, match="temporary stop"):
                await service.delete_session(session_id)
            first = asyncio.create_task(service.delete_session(session_id))
            await asyncio.wait_for(entered.wait(), 2)
            second = asyncio.create_task(service.delete_session(session_id))
            await asyncio.sleep(0)
            assert not second.done()
            first.cancel()
            release.set()
            await second
            assert attempts == 2 and session_id not in service._sessions
        client.portal.call(scenario)
        assert _create_running_session(client) != session_id


@pytest.mark.parametrize("action", ["unplug", "inventory", "rebind", "overflow"])
def test_host_input_cleanup_releases_delivered_and_queued_midi(tmp_path, action):
    from backend.app.models.session import (BindMidiInputRequest, HostMidiDeviceInventoryRequest, HostMidiEventsRequest,
                                          HostMidiRegisterRequest, SessionArpeggiatorConfig)
    with _client(tmp_path) as client:
        session = _create_running_session(client)
        service = client.app.state.container.session_service
        runtime = service._sessions[session]
        async def scenario():
            await service.register_host_midi_bridge("ws", HostMidiRegisterRequest(type="register_host", host_id="host"))
            inventory = HostMidiDeviceInventoryRequest(type="device_inventory", devices=[dict(id="keys", name="Keys",
                selector="keys", host_id="host", backend="host_bridge", timestamp_quality="authoritative")])
            await service.host_midi_device_inventory("ws", inventory)
            await service.bind_midi_input(session, BindMidiInputRequest(midi_input="keys"))
            router = runtime.midi_router
            router.configure([SessionArpeggiatorConfig(arpeggiator_id="arp", enabled=True, input_channel=2,
                target_channel=3, playback_mode="live", processing_mode="bypass")], tempo_bpm=120)
            async def host(messages):
                await service.host_midi_events("ws", HostMidiEventsRequest(type="midi_events", events=[
                    {"device_id": "keys", "midi": message} for message in messages]))
            await host([[0x90, 60, 100], [0xb0, 64, 127], [0x91, 64, 100], [0xb1, 64, 127]])
            router.route_message([0x91, 70, 100], source="manual", target_engine_sample=0)
            router.advance_render_block(block_start_sample=0, block_end_sample=1, sample_rate=48000)
            scheduler = runtime.worker._midi_scheduler
            assert len(scheduler.drain_block(block_start_sample=0, block_end_sample=1)) == 5
            await host([[0x90, 61, 100], [0x91, 65, 100], [0xb0, 64, 0]])
            if action == "unplug":
                await service.release_host_midi_bridge("ws")
            elif action == "overflow":
                from backend.app.models.session import HostMidiOverflowRequest
                ack = await service.host_midi_overflow("ws", HostMidiOverflowRequest(type="input_overflow", dropped_events=5))
                assert ack == {"type": "host_input_reset", "host_id": "host", "dropped_events": 5}
                assert runtime.midi_input == "keys"
            elif action == "inventory":
                await service.host_midi_device_inventory("ws", inventory.model_copy(update={"devices": []}))
            else:
                await service.bind_midi_input(session, BindMidiInputRequest(midi_input="internal:loopback"))
            router.advance_render_block(block_start_sample=1, block_end_sample=2, sample_rate=48000)
            messages = [tuple(e.message) for e in scheduler.drain_block(block_start_sample=1, block_end_sample=2)]
            assert set(messages) == {(0x80, 60, 0), (0x82, 64, 0), (0xb0, 64, 0), (0xb2, 64, 0)}
            assert router.status()[0].held_notes == [70]
        client.portal.call(scenario)


def test_private_material_session_releases_capacity_after_failed_resolution(tmp_path):
    from backend.app.models.session import SessionCreateRequest
    from backend.tests.csound_test_support import load_patch_fixture

    patch = load_patch_fixture("ambient_rounded_sub")
    setup = SessionCreateRequest(patch_id=patch.id)
    with _client(tmp_path, session_max_active_per_client=1) as client:
        service = client.app.state.container.session_service
        with pytest.raises(HTTPException) as missing:
            client.portal.call(partial(service.create_session, setup, isolated=True))
        assert missing.value.status_code == 422
        create = partial(service.create_session, setup, isolated=True, preview_patches={patch.id: patch})
        first = client.portal.call(create)
        with pytest.raises(HTTPException) as full:
            client.portal.call(create)
        assert full.value.status_code == 429
        client.portal.call(service.delete_session, first.session_id)
        second = client.portal.call(create)
        assert second.session_id != first.session_id
        client.portal.call(service.delete_session, second.session_id)


def test_simultaneous_browser_and_observer_loss_stops_once(tmp_path, monkeypatch):
    """Reload closes both sockets. Both grace periods may expire in the same event loop turn."""
    with _client(tmp_path) as client:
        session_id = _create_running_session(client)
        service = client.app.state.container.session_service
        runtime = service._sessions[session_id]
        stopped = []
        stop = service._stop_runtime

        async def count(session):
            stopped.append(session.session_id)
            return await stop(session)

        monkeypatch.setattr(service, "_stop_runtime", count)

        async def scenario():
            async with runtime.lifecycle_lock:
                pending = [asyncio.create_task(service._auto_stop_session_if_running(session_id, reason))
                           for reason in ("browser_clock_controller_disconnect", "disconnect")]
                await asyncio.sleep(0)
                assert not any(t.done() for t in pending)
            await asyncio.gather(*pending)
            assert not runtime.worker.is_running
            assert stopped == [session_id]

        client.portal.call(scenario)


def test_heartbeat_replaces_only_the_active_connection_and_reconnect_cancels_expiry(tmp_path):
    with _client(tmp_path) as client:
        session_id = _create_running_session(client)
        service = client.app.state.container.session_service

        async def scenario():
            await service.frontend_connected(session_id, "left")
            await service.frontend_connected(session_id, "right")
            current = service._frontend_heartbeat_watchdogs[session_id]
            first, other = current["left"], current["right"]
            await service.frontend_heartbeat(session_id, "left")
            assert current["left"] is not first and current["right"] is other
            await asyncio.gather(first, return_exceptions=True)
            assert first.done()
            await service.frontend_disconnected(session_id, "left")
            await service.frontend_heartbeat(session_id, "left")
            await service.frontend_heartbeat("missing", "right")
            assert current == {"right": other}
            assert session_id not in service._frontend_auto_stop_tasks
            await service.frontend_disconnected(session_id, "right")
            assert session_id not in service._frontend_heartbeat_watchdogs
            pending = service._frontend_auto_stop_tasks[session_id]
            await service.frontend_connected(session_id, "new")
            await asyncio.gather(pending, return_exceptions=True)
            assert service._sessions[session_id].worker.is_running
            assert session_id not in service._frontend_auto_stop_tasks
            await service.frontend_disconnected(session_id, "new")

        client.portal.call(scenario)


def test_browser_transport_commands_require_the_reclaimed_controller(tmp_path):
    from backend.app.models.session import BrowserClockSequencerCommandRequest

    with _client(tmp_path) as client:
        session_id = _create_running_session(client)
        service = client.app.state.container.session_service
        response = client.post(f"/api/sessions/{session_id}/sequencer/start", json={
            "config": {"tracks": [{"track_id": "keys"}], "step_count": 64, "playback_end_step": 64},
        })
        assert response.status_code == 200, response.text

        async def scenario():
            async def command(action, owner="new"):
                request = BrowserClockSequencerCommandRequest(type="sequencer_" + action, request_id="call-" + action)
                reply = await service.browser_clock_command_sequencer(session_id, owner, request)
                assert reply["type"] == "sequencer_status" and reply["request_id"] == request.request_id
                assert reply["action"] == request.type
                return reply["sequencer_status"]

            await service.claim_browser_clock_controller(session_id, "old", claim(), send_json=noop, close=noop)
            await service.release_browser_clock_controller(session_id, "old")
            await service.claim_browser_clock_controller(session_id, "new", claim(), send_json=noop, close=noop)
            with pytest.raises(HTTPException) as error:
                await command("stop", "old")
            assert error.value.status_code == 409
            forward = await command("forward")
            assert forward["running"] and forward["transport_subunit"] > 0
            assert (await command("rewind"))["transport_subunit"] == 0
            assert not (await command("stop"))["running"]
            assert service._sessions[session_id].worker.is_running

        client.portal.call(scenario)


def test_host_clock_sync_tracks_age_and_rejects_replaced_bridge(tmp_path):
    from backend.app.models.session import HostMidiRegisterRequest, HostMidiClockSyncRequest

    with _client(tmp_path) as client:
        service = client.app.state.container.session_service

        async def scenario():
            request = HostMidiRegisterRequest(type="register_host", host_id="keys")
            sync = HostMidiClockSyncRequest(type="clock_sync", client_monotonic_ns=12_500_000)
            await service.register_host_midi_bridge("old", request)
            mapping = service._host_midi_bridges.require("old").timing_mapping
            assert mapping.map_to_server_time(0, now_server_ns=0) == (None, True)
            reply = await service.host_midi_clock_sync("old", sync)
            now = reply["server_monotonic_ns"]
            assert reply == {"type": "clock_sync", "host_id": "keys", "server_monotonic_ns": now}
            assert mapping.map_to_server_time(13_500_000, now_server_ns=now) == (now + 1_000_000, False)
            assert mapping.map_to_server_time(13_500_000, now_server_ns=now + 1_000_000_001)[1]
            await service.register_host_midi_bridge("fresh", request)
            with pytest.raises(HTTPException):
                await service.host_midi_clock_sync("old", sync)
            new = service._host_midi_bridges.require("fresh")
            assert new.timing_mapping.map_to_server_time(0, now_server_ns=now) == (None, True)
            await service.release_host_midi_bridge("fresh")

        client.portal.call(scenario)
