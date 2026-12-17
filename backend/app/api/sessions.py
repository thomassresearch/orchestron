from __future__ import annotations

from backend.app.models.engine_stats import EngineStats
from backend.app.models.dx7 import DX7_PREVIEW_KEYS
from backend.app.models.fm6 import FM6_INPUT_RANGES, FM6_KEYS

from fastapi import APIRouter, Depends, Request, Response

from backend.app.api.deps import get_container
from backend.app.core.container import AppContainer
from backend.app.models.audio import MixerUpdate
from backend.app.models.performance_controller import PerformanceControllerUpdate, PerformanceControllerDelta
from backend.app.models.patch import PatchDocument
from pydantic import BaseModel, Field, FiniteFloat, model_validator
from backend.app.models.session import (
    ArpeggiatorConfigurationResult,
    BindMidiInputRequest,
    CompileResponse,
    ArpeggiatorCommand,
    ArrangerTransportRequest,
    SessionArpeggiatorConfigRequest,
    SessionArpeggiatorStatus,
    SessionSequencerConfigRequest,
    SessionDeviceTransportRequest,
    SessionSequencerQueuePadRequest,
    SessionAuditionRequest,
    SessionLaneOutputRequest,
    SessionSequencerStartRequest,
    SessionSequencerSeekRequest,
    SessionSequencerStatus,
    SessionMidiEventRequest,
    SamplePreviewRequest,
    SessionActionResponse,
    SessionCreateRequest,
    SessionCreateResponse,
    SessionInfo,
    SessionInstrumentValidationRequest,
    SessionInstrumentValidationResponse,
)

router = APIRouter(prefix="/sessions", tags=["sessions"])


class PreviewSessionRequest(BaseModel):
    isolated: bool = False
    session: SessionCreateRequest
    patches: list[PatchDocument] = Field(min_length=1, max_length=64)

    @model_validator(mode="after")
    def unique_patch_ids(self):
        if len({p.id for p in self.patches}) != len(self.patches):
            raise ValueError("Preview patch IDs must be unique")
        return self


@router.post("/preview", response_model=SessionCreateResponse, status_code=201)
async def preview_session(request_body: PreviewSessionRequest, request: Request,
                          container: AppContainer = Depends(get_container)):
    return await container.session_service.create_session(request_body.session,
        client_key=request.client.host if request.client else "unknown",
        isolated=request_body.isolated, preview_patches={p.id: p for p in request_body.patches})


class Dx7PreviewUpdate(BaseModel):
    voice: str | None = Field(min_length=208, max_length=208)


@router.patch("/{session_id}/instruments/{assignment_id}/dx7-preview", status_code=204)
async def update_dx7_preview(session_id: str, assignment_id: str, body: Dx7PreviewUpdate,
                             container: AppContainer = Depends(get_container)):
    await container.session_service.update_dx7_preview(session_id, assignment_id, body.voice)
    return Response(status_code=204)


class Fm6PreviewUpdate(BaseModel):
    node_id: str
    values: dict[str, FiniteFloat] = Field(min_length=1, max_length=max(len(DX7_PREVIEW_KEYS), len(FM6_KEYS) + len(FM6_INPUT_RANGES)))


@router.patch("/{session_id}/instruments/{assignment_id}/fm6-preview", status_code=204)
async def update_fm6_preview(session_id: str, assignment_id: str, body: Fm6PreviewUpdate,
                             container: AppContainer = Depends(get_container)):
    await container.session_service.update_fm6_preview(session_id, assignment_id, body.node_id, body.values)
    return Response(status_code=204)


@router.get("/{session_id}/mixer")
async def get_mixer(session_id: str, container: AppContainer = Depends(get_container)):
    return await container.session_service.get_mixer(session_id)


@router.put("/{session_id}/mixer")
async def update_mixer(session_id: str, request_body: MixerUpdate, container: AppContainer = Depends(get_container)):
    return await container.session_service.update_mixer(session_id, request_body)


@router.get("/{session_id}/performance-controllers")
async def get_all_performance_controllers(session_id: str, container: AppContainer = Depends(get_container)):
    return await container.session_service.get_performance_controllers(session_id)


@router.get("/{session_id}/instruments/{assignment_id}/performance-controllers")
async def get_performance_controllers(session_id: str, assignment_id: str, container: AppContainer = Depends(get_container)):
    return await container.session_service.get_performance_controllers(session_id, assignment_id)


@router.patch("/{session_id}/instruments/{assignment_id}/performance-controllers")
async def patch_performance_controllers(session_id: str, assignment_id: str,
        request_body: PerformanceControllerDelta, container: AppContainer = Depends(get_container)):
    return await container.session_service.patch_performance_controllers(session_id, assignment_id, request_body)


@router.put("/{session_id}/instruments/{assignment_id}/performance-controllers", response_model=PerformanceControllerUpdate)
async def update_performance_controllers(session_id: str, assignment_id: str,
        request_body: PerformanceControllerUpdate, container: AppContainer = Depends(get_container)):
    return await container.session_service.update_performance_controllers(session_id, assignment_id, request_body.values)


@router.post("", response_model=SessionCreateResponse, status_code=201)
async def create_session(
    request_body: SessionCreateRequest,
    request: Request,
    container: AppContainer = Depends(get_container),
) -> SessionCreateResponse:
    client_key = request.client.host if request.client is not None else "unknown"
    return await container.session_service.create_session(request_body, client_key=client_key)


@router.post("/validate-instruments", response_model=SessionInstrumentValidationResponse)
async def validate_instruments(
    request_body: SessionInstrumentValidationRequest,
    container: AppContainer = Depends(get_container),
) -> SessionInstrumentValidationResponse:
    return await container.session_service.validate_session_instruments(request_body)


@router.get("", response_model=list[SessionInfo])
async def list_sessions(container: AppContainer = Depends(get_container)) -> list[SessionInfo]:
    return await container.session_service.list_sessions()


@router.get("/{session_id}/engine-stats", response_model=EngineStats)
async def engine_stats(session_id: str, container: AppContainer = Depends(get_container)) -> EngineStats:
    return await container.session_service.get_engine_stats(session_id)


@router.get("/{session_id}", response_model=SessionInfo)
async def get_session(session_id: str, container: AppContainer = Depends(get_container)) -> SessionInfo:
    return await container.session_service.get_session(session_id)


@router.post("/{session_id}/compile", response_model=CompileResponse)
async def compile_session(session_id: str, container: AppContainer = Depends(get_container)) -> CompileResponse:
    return await container.session_service.compile_session(session_id)


@router.post("/{session_id}/start", response_model=SessionActionResponse)
async def start_session(session_id: str, container: AppContainer = Depends(get_container)) -> SessionActionResponse:
    return await container.session_service.start_session(session_id)


@router.post("/{session_id}/stop", response_model=SessionActionResponse)
async def stop_session(session_id: str, container: AppContainer = Depends(get_container)) -> SessionActionResponse:
    return await container.session_service.stop_session(session_id)


@router.post("/{session_id}/panic", response_model=SessionActionResponse)
async def panic_session(session_id: str, container: AppContainer = Depends(get_container)) -> SessionActionResponse:
    return await container.session_service.panic_session(session_id)


@router.post("/{session_id}/instruments/{assignment_id}/sample-preview", status_code=204)
async def sample_preview(
    session_id: str, assignment_id: str, request: SamplePreviewRequest,
    container: AppContainer = Depends(get_container),
) -> Response:
    await container.session_service.sample_preview(session_id, assignment_id, request)
    return Response(status_code=204)


@router.post("/{session_id}/midi-event", response_model=SessionActionResponse)
async def midi_event(
    session_id: str,
    request: SessionMidiEventRequest,
    container: AppContainer = Depends(get_container),
) -> SessionActionResponse:
    return await container.session_service.send_midi_event(session_id, request)


@router.put("/{session_id}/sequencer/config", response_model=SessionSequencerStatus)
async def configure_sequencer(
    session_id: str,
    request: SessionSequencerConfigRequest,
    container: AppContainer = Depends(get_container),
) -> SessionSequencerStatus:
    return await container.session_service.configure_session_sequencer(session_id, request)


@router.get("/{session_id}/sequencer/config")
async def sequencer_configuration(session_id: str, container: AppContainer = Depends(get_container)) -> dict:
    return await container.session_service.get_session_sequencer_configuration(session_id)


@router.put("/{session_id}/arpeggiators/config")
async def configure_arpeggiators(
    session_id: str,
    request: SessionArpeggiatorConfigRequest,
    container: AppContainer = Depends(get_container),
    include_generation: bool = False,
) -> list[SessionArpeggiatorStatus] | ArpeggiatorConfigurationResult:
    revision, status = await container.session_service.configure_session_arpeggiators(session_id, request)
    if include_generation:
        return ArpeggiatorConfigurationResult(configuration_generation=revision, arpeggiators=status)
    return status


@router.post("/{session_id}/arpeggiators/{arpeggiator_id}/command", response_model=list[SessionArpeggiatorStatus])
async def command_arpeggiator(session_id: str, arpeggiator_id: str, request: ArpeggiatorCommand,
                             container: AppContainer = Depends(get_container)):
    return await container.session_service.command_session_arpeggiator(session_id, arpeggiator_id, request)


@router.put("/{session_id}/sequencer/arranger", response_model=SessionSequencerStatus)
async def set_arranger_active(session_id: str, request: ArrangerTransportRequest,
                             container: AppContainer = Depends(get_container)):
    return await container.session_service.set_session_arranger_active(session_id, request.active)


@router.post("/{session_id}/sequencer/device-transport", response_model=SessionSequencerStatus)
async def device_transport(session_id: str, payload: SessionDeviceTransportRequest,
                           container: AppContainer = Depends(get_container)) -> SessionSequencerStatus:
    return await container.session_service.device_transport(session_id, payload)


@router.post("/{session_id}/sequencer/start", response_model=SessionSequencerStatus)
async def start_sequencer(
    session_id: str,
    request: SessionSequencerStartRequest,
    container: AppContainer = Depends(get_container),
) -> SessionSequencerStatus:
    return await container.session_service.start_session_sequencer(session_id, request)


@router.post("/{session_id}/sequencer/seek", response_model=SessionSequencerStatus)
async def seek_sequencer(
    session_id: str,
    request: SessionSequencerSeekRequest,
    container: AppContainer = Depends(get_container),
) -> SessionSequencerStatus:
    return await container.session_service.seek_session_sequencer(session_id, request)


@router.post("/{session_id}/sequencer/stop", response_model=SessionSequencerStatus)
async def stop_sequencer(
    session_id: str,
    container: AppContainer = Depends(get_container),
) -> SessionSequencerStatus:
    return await container.session_service.stop_session_sequencer(session_id)


@router.get("/{session_id}/sequencer/status", response_model=SessionSequencerStatus)
async def sequencer_status(
    session_id: str,
    container: AppContainer = Depends(get_container),
) -> SessionSequencerStatus:
    return await container.session_service.get_session_sequencer_status(session_id)


@router.post("/{session_id}/sequencer/rewind", response_model=SessionSequencerStatus)
async def rewind_sequencer_cycle(
    session_id: str,
    container: AppContainer = Depends(get_container),
) -> SessionSequencerStatus:
    return await container.session_service.rewind_session_sequencer_cycle(session_id)


@router.post("/{session_id}/sequencer/forward", response_model=SessionSequencerStatus)
async def forward_sequencer_cycle(
    session_id: str,
    container: AppContainer = Depends(get_container),
) -> SessionSequencerStatus:
    return await container.session_service.forward_session_sequencer_cycle(session_id)


@router.post("/{session_id}/sequencer/tracks/{track_id}/queue-pad", response_model=SessionSequencerStatus)
async def queue_sequencer_pad(
    session_id: str,
    track_id: str,
    request: SessionSequencerQueuePadRequest,
    container: AppContainer = Depends(get_container),
) -> SessionSequencerStatus:
    return await container.session_service.queue_session_sequencer_pad(session_id, track_id, request)


@router.put("/{session_id}/midi-input", response_model=SessionInfo)
async def bind_midi_input(
    session_id: str,
    request: BindMidiInputRequest,
    container: AppContainer = Depends(get_container),
) -> SessionInfo:
    return await container.session_service.bind_midi_input(session_id, request)


@router.delete("/{session_id}", status_code=204)
async def delete_session(session_id: str, container: AppContainer = Depends(get_container)) -> Response:
    await container.session_service.delete_session(session_id)
    return Response(status_code=204)


@router.post("/{session_id}/sequencer/audition", response_model=SessionSequencerStatus)
async def audition_sequence(session_id: str, request: SessionAuditionRequest,
                            container: AppContainer = Depends(get_container)) -> SessionSequencerStatus:
    return await container.session_service.audition_session(session_id, request)


@router.put("/{session_id}/sequencer/lane-output", response_model=SessionSequencerStatus)
async def set_lane_output(session_id: str, request: SessionLaneOutputRequest,
                          container: AppContainer = Depends(get_container)) -> SessionSequencerStatus:
    return await container.session_service.set_lane_output(session_id, request)
