from __future__ import annotations

import asyncio
import contextlib
import json
import time
from uuid import uuid4

from anyio import CancelScope
from fastapi import APIRouter, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.responses import JSONResponse
from pydantic import ValidationError

from backend.app.core.container import AppContainer
from backend.app.models.session import (
    BrowserClockDeviceTransportRequest,
    BROWSER_CLOCK_RENDER_QUEUE_MAXSIZE,
    BrowserClockClaimControllerRequest,
    BrowserClockClockSyncRequest,
    BrowserClockManualMidiRequest,
    BrowserClockQueuePadControlRequest,
    BrowserClockAuditionRequest,
    BrowserClockLaneOutputRequest,
    BrowserClockReleaseControllerRequest,
    BrowserClockRequestRenderRequest,
    BrowserClockSequencerCommandRequest,
    BrowserClockSequencerStartControlRequest,
    BrowserClockTimingReportRequest,
    HostMidiClockSyncRequest,
    HostMidiDeviceInventoryRequest,
    HostMidiEventsRequest,
    HostMidiOverflowRequest,
    HostMidiRegisterRequest,
)
from backend.app.services.event_bus import SessionEventSubscriptionLimitExceededError

router = APIRouter(tags=["ws"])
BrowserClockRenderJob = tuple[BrowserClockRequestRenderRequest, int]
_BROWSER_CLOCK_POLICY_VIOLATION_CLOSE_CODE = 1008
_SESSION_EVENT_POLICY_VIOLATION_CLOSE_CODE = 1008


def _http_error_detail(detail: object) -> str:
    if isinstance(detail, str):
        return detail
    try:
        return json.dumps(detail)
    except TypeError:
        return str(detail)


async def _deny_websocket(websocket: WebSocket, *, status_code: int, detail: object) -> None:
    try:
        await websocket.send_denial_response(
            JSONResponse(
                {"detail": detail},
                status_code=status_code,
            )
        )
    except RuntimeError:
        await websocket.close(code=_SESSION_EVENT_POLICY_VIOLATION_CLOSE_CODE, reason="websocket_denied")


@router.websocket("/ws/sessions/{session_id}")
async def session_events(websocket: WebSocket, session_id: str) -> None:
    container: AppContainer = websocket.app.state.container
    client_key = websocket.client.host if websocket.client is not None else "unknown"
    try:
        await container.session_service.validate_session_event_ws_connect(session_id, client_key=client_key)
        queue = await container.event_bus.subscribe(session_id)
    except HTTPException as exc:
        await _deny_websocket(websocket, status_code=exc.status_code, detail=exc.detail)
        return
    except SessionEventSubscriptionLimitExceededError as exc:
        await _deny_websocket(websocket, status_code=429, detail=str(exc))
        return

    try:
        await websocket.accept()
    except Exception:
        await container.event_bus.unsubscribe(session_id, queue)
        raise
    connection_id = str(uuid4())
    await container.session_service.frontend_connected(session_id, connection_id)

    async def send_loop() -> None:
        while True:
            event = await queue.get()
            await websocket.send_json(event.model_dump(mode="json"))

    async def receive_loop() -> None:
        while True:
            message = await websocket.receive_text()
            try:
                payload = json.loads(message)
            except json.JSONDecodeError:
                continue
            if not isinstance(payload, dict):
                continue
            if payload.get("type") == "heartbeat":
                await container.session_service.frontend_heartbeat(session_id, connection_id)

    try:
        sender_task = asyncio.create_task(send_loop(), name=f"ws-session-send:{session_id}")
        receiver_task = asyncio.create_task(receive_loop(), name=f"ws-session-recv:{session_id}")
        done, pending = await asyncio.wait({sender_task, receiver_task}, return_when=asyncio.FIRST_COMPLETED)

        for task in pending:
            task.cancel()
        for task in pending:
            with contextlib.suppress(asyncio.CancelledError, WebSocketDisconnect):
                await task

        for task in done:
            exception = task.exception()
            if exception is None or isinstance(exception, WebSocketDisconnect):
                continue
            raise exception
    except asyncio.CancelledError:
        raise
    except WebSocketDisconnect:
        pass
    finally:
        await container.event_bus.unsubscribe(session_id, queue)
        await container.session_service.frontend_disconnected(session_id, connection_id)


@router.websocket("/ws/sessions/{session_id}/browser-clock")
async def browser_clock_controller(websocket: WebSocket, session_id: str) -> None:
    await websocket.accept()

    container: AppContainer = websocket.app.state.container
    connection_id = str(uuid4())
    send_lock = asyncio.Lock()
    render_queue: asyncio.Queue[BrowserClockRenderJob | None] = asyncio.Queue(
        maxsize=BROWSER_CLOCK_RENDER_QUEUE_MAXSIZE
    )

    async def send_json(payload: dict[str, object]) -> None:
        async with send_lock:
            await websocket.send_json(payload)

    async def send_bytes(payload: bytes) -> None:
        async with send_lock:
            await websocket.send_bytes(payload)

    async def close_socket(code: int, reason: str) -> None:
        async with send_lock:
            await websocket.close(code=code, reason=reason)

    async def send_render_chunk(metadata: dict[str, object], pcm: bytes) -> None:
        async with send_lock:
            await websocket.send_json(metadata)
            await websocket.send_bytes(pcm)

    async def reject_policy_violation(detail: str) -> None:
        await send_json({"type": "engine_error", "detail": detail})
        await close_socket(_BROWSER_CLOCK_POLICY_VIOLATION_CLOSE_CODE, "browser_clock_policy_violation")

    def coalesce_steady_render_work(
        request: BrowserClockRequestRenderRequest,
        server_received_ns: int,
        *,
        max_blocks_per_request: int,
    ) -> bool:
        if request.priority != "steady":
            return False

        retained: list[BrowserClockRenderJob | None] = []
        total_blocks = request.block_count
        oldest_received_ns = server_received_ns

        while True:
            try:
                job = render_queue.get_nowait()
            except asyncio.QueueEmpty:
                break

            if job is None:
                retained.append(job)
                continue

            queued_request, queued_received_ns = job
            if queued_request.priority == "steady":
                total_blocks += queued_request.block_count
                oldest_received_ns = min(oldest_received_ns, queued_received_ns)
            else:
                retained.append(job)

        try:
            for job in retained:
                render_queue.put_nowait(job)

            if render_queue.full():
                return False

            render_queue.put_nowait(
                (
                    request.model_copy(
                        update={"block_count": max(1, min(total_blocks, max_blocks_per_request))}
                    ),
                    oldest_received_ns,
                )
            )
        except asyncio.QueueFull:
            return False
        return True

    async def render_worker() -> None:
        while True:
            job = await render_queue.get()
            if job is None:
                return

            request, server_received_ns = job
            try:
                metadata, pcm = await container.session_service.render_browser_clock_audio(
                    session_id,
                    connection_id,
                    request,
                    server_received_ns=server_received_ns,
                )
                try:
                    await container.session_service.require_browser_clock_controller(session_id, connection_id)
                except HTTPException:
                    continue
                await send_render_chunk(metadata, pcm)
            except asyncio.CancelledError:
                raise
            except HTTPException as exc:
                with contextlib.suppress(WebSocketDisconnect, RuntimeError):
                    await send_json({"type": "engine_error", "detail": _http_error_detail(exc.detail)})
            except WebSocketDisconnect:
                raise
            except Exception as exc:
                with contextlib.suppress(WebSocketDisconnect, RuntimeError):
                    await send_json({"type": "engine_error", "detail": str(exc)})

    render_worker_task = asyncio.create_task(render_worker(), name=f"ws-browser-clock-render:{session_id}")
    start_tasks: set[asyncio.Task] = set()

    async def prepare_start(request: BrowserClockSequencerStartControlRequest) -> None:
        # Keep receiving refills, Stop and pad commands while the compiler works.
        try:
            response = await container.session_service.browser_clock_start_sequencer(session_id, connection_id, request)
            await send_json(response)
        except HTTPException as exc:
            await send_json({"type": "engine_error", "detail": _http_error_detail(exc.detail)})
        except (WebSocketDisconnect, RuntimeError):
            pass

    try:
        while True:
            message = await websocket.receive_text()
            try:
                payload = json.loads(message)
            except json.JSONDecodeError:
                await send_json({"type": "engine_error", "detail": "Browser-clock messages must be valid JSON."})
                continue

            if not isinstance(payload, dict):
                await send_json({"type": "engine_error", "detail": "Browser-clock messages must be JSON objects."})
                continue

            message_type = payload.get("type")
            server_received_ns = time.perf_counter_ns()
            try:
                if message_type == "claim_controller":
                    response = await container.session_service.claim_browser_clock_controller(
                        session_id,
                        connection_id,
                        BrowserClockClaimControllerRequest.model_validate(payload),
                        send_json=send_json,
                        close=close_socket,
                    )
                    await send_json(response)
                    continue

                if message_type == "request_render":
                    request = BrowserClockRequestRenderRequest.model_validate(payload)
                    _runtime, lease = await container.session_service.require_browser_clock_controller(
                        session_id,
                        connection_id,
                    )
                    if request.block_count > lease.max_blocks_per_request:
                        await reject_policy_violation(
                            "Browser-clock render request exceeds the active controller block budget "
                            f"({lease.max_blocks_per_request})."
                        )
                        return

                    try:
                        render_queue.put_nowait((request, server_received_ns))
                    except asyncio.QueueFull:
                        if not coalesce_steady_render_work(
                            request,
                            server_received_ns,
                            max_blocks_per_request=lease.max_blocks_per_request,
                        ):
                            await reject_policy_violation("Browser-clock render queue budget exceeded.")
                            return
                    continue

                if message_type == "clock_sync":
                    await container.session_service.require_browser_clock_controller(session_id, connection_id)
                    server_sent_ns = time.perf_counter_ns()
                    request = BrowserClockClockSyncRequest.model_validate(payload)
                    await send_json(
                        {
                            "type": "clock_sync",
                            "request_id": request.request_id,
                            "client_send_perf_ms": request.client_send_perf_ms,
                            "server_received_monotonic_ns": server_received_ns,
                            "server_sent_monotonic_ns": server_sent_ns,
                        }
                    )
                    continue

                if message_type == "mixer_update":
                    try:
                        await container.session_service.require_browser_clock_controller(session_id, connection_id)
                        from backend.app.models.audio import MixerUpdate
                        result = await container.session_service.update_mixer(session_id,
                            MixerUpdate.model_validate(payload.get("controls", {})))
                        await send_json({"type": "mixer_ack", "request_id": payload.get("request_id"), **result})
                    except (HTTPException, ValueError) as exc:
                        await send_json({"type": "mixer_error", "request_id": payload.get("request_id"),
                                         "detail": str(getattr(exc, "detail", exc))})
                    continue

                if message_type == "manual_midi":
                    await container.session_service.browser_clock_manual_midi(
                        session_id,
                        connection_id,
                        BrowserClockManualMidiRequest.model_validate(payload),
                        server_received_ns=server_received_ns,
                    )
                    continue

                if message_type == "timing_report":
                    await container.session_service.browser_clock_timing_report(
                        session_id,
                        connection_id,
                        BrowserClockTimingReportRequest.model_validate(payload),
                        server_received_ns=server_received_ns,
                    )
                    continue

                if message_type == "device_transport":
                    request = BrowserClockDeviceTransportRequest.model_validate(payload)
                    async def device_command(request=request):
                        try:
                            response = await container.session_service.browser_clock_device_transport(session_id, connection_id, request)
                            await send_json(response)
                        except (HTTPException, ValueError) as exc:
                            await send_json({"type": "sequencer_error", "request_id": request.request_id,
                                             "detail": str(getattr(exc, "detail", exc))})
                        except (WebSocketDisconnect, RuntimeError):
                            pass
                    task = asyncio.create_task(device_command(), name=f"ws-device-transport:{session_id}")
                    start_tasks.add(task)
                    task.add_done_callback(start_tasks.discard)
                    await asyncio.sleep(0)
                    continue

                if message_type == "sequencer_start":
                    request = BrowserClockSequencerStartControlRequest.model_validate(payload)
                    task = asyncio.create_task(prepare_start(request), name=f"ws-sequencer-start:{session_id}")
                    start_tasks.add(task)
                    task.add_done_callback(start_tasks.discard)
                    await asyncio.sleep(0)
                    continue

                if message_type in {"sequencer_stop", "sequencer_rewind", "sequencer_forward"}:
                    response = await container.session_service.browser_clock_command_sequencer(
                        session_id,
                        connection_id,
                        BrowserClockSequencerCommandRequest.model_validate(payload),
                    )
                    await send_json(response)
                    continue

                if message_type == "lane_output":
                    try:
                        response = await container.session_service.browser_clock_lane_output(
                            session_id, connection_id, BrowserClockLaneOutputRequest.model_validate(payload))
                        await send_json(response)
                    except (HTTPException, ValueError) as exc:
                        await send_json({"type": "sequencer_error", "request_id": payload.get("request_id"),
                                         "detail": str(getattr(exc, "detail", exc))})
                    continue

                if message_type == "audition":
                    try:
                        response = await container.session_service.browser_clock_audition(
                            session_id, connection_id, BrowserClockAuditionRequest.model_validate(payload))
                        await send_json(response)
                    except (HTTPException, ValidationError, ValueError) as exc:
                        await send_json({"type": "sequencer_error", "request_id": payload.get("request_id"),
                            "detail": _http_error_detail(exc.detail) if isinstance(exc, HTTPException) else str(exc)})
                    continue

                if message_type == "queue_pad":
                    response = await container.session_service.browser_clock_queue_pad(
                        session_id,
                        connection_id,
                        BrowserClockQueuePadControlRequest.model_validate(payload),
                    )
                    await send_json(response)
                    continue

                if message_type == "release_controller":
                    await container.session_service.browser_clock_release_controller(
                        session_id,
                        connection_id,
                        BrowserClockReleaseControllerRequest.model_validate(payload),
                    )
                    await close_socket(1000, "controller_released")
                    return

                await send_json(
                    {
                        "type": "engine_error",
                        "detail": f"Unsupported browser-clock message type: {message_type!r}",
                    }
                )
            except ValidationError as exc:
                await send_json({"type": "engine_error", "detail": str(exc)})
                if message_type in {"claim_controller", "request_render", "timing_report", "manual_midi"}:
                    await close_socket(_BROWSER_CLOCK_POLICY_VIOLATION_CLOSE_CODE, "browser_clock_policy_violation")
                    return
            except HTTPException as exc:
                await send_json({"type": "engine_error", "detail": _http_error_detail(exc.detail)})
                if (
                    exc.status_code in {422, 429}
                    and message_type in {"claim_controller", "request_render", "timing_report", "manual_midi"}
                ):
                    await close_socket(_BROWSER_CLOCK_POLICY_VIOLATION_CLOSE_CODE, "browser_clock_policy_violation")
                    return
            except WebSocketDisconnect:
                raise
            except Exception as exc:
                await send_json({"type": "engine_error", "detail": str(exc)})
    except asyncio.CancelledError:
        raise
    except WebSocketDisconnect:
        pass
    finally:
        for task in start_tasks:
            task.cancel()
        await asyncio.gather(*start_tasks, return_exceptions=True)
        try:
            render_queue.put_nowait(None)
        except asyncio.QueueFull:
            render_worker_task.cancel()
        with contextlib.suppress(asyncio.CancelledError, WebSocketDisconnect):
            await render_worker_task
        with contextlib.suppress(HTTPException):
            await container.session_service.release_browser_clock_controller(session_id, connection_id)


@router.websocket("/ws/host-midi")
async def host_midi_bridge(websocket: WebSocket) -> None:
    container: AppContainer = websocket.app.state.container
    expected_token = container.settings.host_midi_token
    authorization_header = websocket.headers.get("authorization", "").strip()

    await websocket.accept()

    if not expected_token:
        await websocket.send_json({"type": "engine_error", "detail": "Host MIDI bridge is disabled."})
        await websocket.close(code=4403, reason="host_midi_disabled")
        return
    if authorization_header != f"Bearer {expected_token}":
        await websocket.send_json({"type": "engine_error", "detail": "Host MIDI bridge authorization failed."})
        await websocket.close(code=4403, reason="host_midi_unauthorized")
        return

    connection_id = str(uuid4())
    send_lock = asyncio.Lock()

    async def send_json(payload: dict[str, object]) -> None:
        async with send_lock:
            await websocket.send_json(payload)

    try:
        while True:
            message = await websocket.receive_text()
            try:
                payload = json.loads(message)
            except json.JSONDecodeError:
                await send_json({"type": "engine_error", "detail": "Host MIDI messages must be valid JSON."})
                continue

            if not isinstance(payload, dict):
                await send_json({"type": "engine_error", "detail": "Host MIDI messages must be JSON objects."})
                continue

            message_type = payload.get("type")
            try:
                if message_type == "register_host":
                    await send_json(
                        await container.session_service.register_host_midi_bridge(
                            connection_id,
                            HostMidiRegisterRequest.model_validate(payload),
                        )
                    )
                    continue

                if message_type == "clock_sync":
                    await send_json(
                        await container.session_service.host_midi_clock_sync(
                            connection_id,
                            HostMidiClockSyncRequest.model_validate(payload),
                        )
                    )
                    continue

                if message_type == "device_inventory":
                    await send_json(
                        await container.session_service.host_midi_device_inventory(
                            connection_id,
                            HostMidiDeviceInventoryRequest.model_validate(payload),
                        )
                    )
                    continue

                if message_type == "input_overflow":
                    await send_json(await container.session_service.host_midi_overflow(
                        connection_id, HostMidiOverflowRequest.model_validate(payload)
                    ))
                    continue

                if message_type == "midi_events":
                    await container.session_service.host_midi_events(
                        connection_id,
                        HostMidiEventsRequest.model_validate(payload),
                    )
                    continue

                await send_json(
                    {
                        "type": "engine_error",
                        "detail": f"Unsupported host MIDI message type: {message_type!r}",
                    }
                )
            except ValidationError as exc:
                await send_json({"type": "engine_error", "detail": str(exc)})
            except HTTPException as exc:
                await send_json({"type": "engine_error", "detail": _http_error_detail(exc.detail)})
            except WebSocketDisconnect:
                raise
            except Exception as exc:
                await send_json({"type": "engine_error", "detail": str(exc)})
    except asyncio.CancelledError:
        raise
    except WebSocketDisconnect:
        pass
    finally:
        with CancelScope(shield=True), contextlib.suppress(HTTPException):
            await container.session_service.release_host_midi_bridge(connection_id)
