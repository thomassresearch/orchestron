from __future__ import annotations

from backend.app.services.instrument_automation import validate_automation_routing

from backend.app.services.sequencer_runtime_constants import TRANSPORT_SUBUNITS_PER_BEAT

import asyncio
import logging
from dataclasses import dataclass
from datetime import datetime, timezone
import math
import time
from typing import Any
from uuid import uuid4

from fastapi import HTTPException

from backend.app.core.config import Settings
from backend.app.services.singer_client import RendererError
from backend.app.services.singer_playback import SoloPlayback
from backend.app.services.singer_assets import SingerAssets
from backend.app.engine.renderer_factory import create_realtime_renderer
from backend.app.engine.render_release import RenderRelease
from backend.app.models.engine_stats import EngineStats
from backend.app.engine.render_capacity import PROCESS_RENDER_ADMISSION
from backend.app.engine.session_runtime import RuntimeSession
from backend.app.models.sample_player import SampleAssets
from backend.app.models.audio import AudioGraph, MixerState, MixerUpdate, MixerStrip, MixerSend
from backend.app.services.audio_routing_service import ResolvedAudioRoute, resolve_audio_routes
from backend.app.services.compiler_mixer import ResolvedMixerGraph, mixer_control_values, audio_graph_from_routes, normalize_audio_inputs
from backend.app.models.performance_controller import automatic_channels
from backend.app.services.performance_controller_service import controller_definitions, validate_controller_values, controller_bindings, controller_manifest_for_targets
from backend.app.engine.performance_controllers import ControllerRevisionConflict
from backend.app.models.session import (
    BrowserClockClaimControllerRequest,
    BrowserClockManualMidiRequest,
    BrowserClockQueuePadControlRequest,
    BrowserClockReleaseControllerRequest,
    BrowserClockRequestRenderRequest,
    BrowserClockSequencerCommandRequest,
    BrowserClockSequencerStartControlRequest,
    BrowserClockTimingReportRequest,
    BindMidiInputRequest,
    CompileResponse,
    HostMidiClockSyncRequest,
    HostMidiDeviceInventoryRequest,
    HostMidiOverflowRequest,
    HostMidiEventsRequest,
    HostMidiRegisterRequest,
    MidiInputRef,
    ArpeggiatorCommand,
    SessionArpeggiatorConfigRequest,
    SessionArpeggiatorStatus,
    SessionSequencerConfigRequest,
    SessionDeviceTransportRequest,
    BrowserClockDeviceTransportRequest,
    SessionSequencerQueuePadRequest,
    SessionAuditionRequest,
    SessionLaneOutputRequest,
    BrowserClockLaneOutputRequest,
    BrowserClockAuditionRequest,
    SessionSequencerStartRequest,
    SessionSequencerSeekRequest,
    SessionSequencerStatus,
    SessionMidiEventRequest,
    SamplePreviewRequest,
    SessionActionResponse,
    SessionCreateRequest,
    SessionCreateResponse,
    SessionEvent,
    SessionInfo,
    SessionInstrumentAssignment,
    SessionInstrumentValidationRequest,
    SessionInstrumentValidationResponse,
    SessionResolvedEffectRoute,
    SessionState,
)
from backend.app.models.dx7 import DX7_PREVIEW_KEYS, node_voice
from backend.app.services.compiler_fm6 import preview_channel, preview_values, preview_writes
from backend.app.services.compiler_common import CompilationError
from backend.app.services.compiler_service import CompilerService
from backend.app.services.event_bus import SessionEventBus
from backend.app.services.host_midi_bridge_registry import (
    HostMidiBridgeLease,
    HostMidiBridgeRegistry,
    session_midi_request_from_bytes,
)
from backend.app.services.midi_service import INTERNAL_LOOPBACK_ID, INTERNAL_LOOPBACK_SELECTOR, MidiService
from backend.app.services.patch_service import PatchService
from backend.app.services.arpeggiator_runtime import MidiSourceContext, PerformanceMidiRouter
from backend.app.services.browser_clock_policy import (
    BROWSER_TIMING_REPORT_INTERVAL_MS,
    BrowserClockClose,
    BrowserClockControllerLease,
    BrowserClockSendJson,
    consume_browser_clock_manual_midi_token,
    validate_browser_clock_claim_budget,
    validate_browser_clock_manual_midi_horizon,
    validate_browser_clock_timing_budget,
)
from backend.app.services.browser_clock_runtime import BrowserClockRuntimeCoordinator
from backend.app.services.sequencer_runtime import SessionSequencerRuntime
from backend.app.services.sequencer_preparation import SequencerPreparationService, SupersededConfigurationError
from backend.app.services.session_admission import SessionAdmissionController
from backend.app.services.session_connection_registry import SessionConnectionRegistry
from backend.app.services.session_instrument_resolver import SessionInstrumentResolver
from backend.app.services.session_performance_runtime import SessionPerformanceRuntimeCoordinator

logger = logging.getLogger(__name__)


@dataclass(slots=True)
class _ResolvedRack:
    instruments: list[SessionInstrumentAssignment]
    assets: SampleAssets
    graph: AudioGraph | None
    mixer: MixerState
    resolved: ResolvedMixerGraph | None
    legacy_routes: list[ResolvedAudioRoute]

    def validation(self) -> SessionInstrumentValidationResponse:
        if self.resolved is None:
            return SessionInstrumentValidationResponse(
                instruments=self.instruments, audio_graph=audio_graph_from_routes(self.legacy_routes),
                resolved_routes=[SessionResolvedEffectRoute(
                    source_id=r.source_assignment_id, source_outlet=r.source_port_name,
                    target_id=r.target_assignment_id, target_inlet=r.target_port_name,
                ) for r in self.legacy_routes],
            )
        return SessionInstrumentValidationResponse(
            instruments=self.instruments, audio_graph=self.graph, diagnostics=self.resolved.diagnostics,
            resolved_routes=[SessionResolvedEffectRoute(
                source_id=r.source_id, source_outlet=r.source_port, target_id=r.target_id, target_inlet=r.target_port,
            ) for r in self.resolved.routes],
        )


class SessionService:
    def __init__(
        self,
        settings: Settings,
        patch_service: PatchService,
        compiler_service: CompilerService,
        midi_service: MidiService,
        event_bus: SessionEventBus,
        *,
        renderer_options=None,
    ) -> None:
        self._settings = settings
        self.singer_assets = SingerAssets(settings)
        self._renderer_options = renderer_options
        self._render_release = RenderRelease(settings)
        self._render_admission = renderer_options.admission if renderer_options is not None else PROCESS_RENDER_ADMISSION
        self._compiler_service = compiler_service
        self._patch_service = patch_service
        self._midi_service = midi_service
        self._event_bus = event_bus
        self._admission = SessionAdmissionController(settings)
        self._browser_clock_runtime = BrowserClockRuntimeCoordinator()
        self._performance_runtime = SessionPerformanceRuntimeCoordinator(settings, self._publish_from_thread)
        self._preparation = SequencerPreparationService()
        self._sessions: dict[str, RuntimeSession] = {}
        self._connections = SessionConnectionRegistry()
        self._frontend_heartbeat_watchdogs: dict[str, dict[str, asyncio.Task[None]]] = {}
        self._frontend_auto_stop_tasks: dict[str, asyncio.Task[None]] = {}
        self._browser_clock_auto_stop_tasks: dict[str, asyncio.Task[None]] = {}
        self._host_midi_bridges = HostMidiBridgeRegistry()
        self._session_last_activity: dict[str, float] = {}
        self._session_idle_tasks: dict[str, asyncio.Task[None]] = {}
        self._lock = asyncio.Lock()
        self._loop: asyncio.AbstractEventLoop | None = None

    async def create_session(
        self,
        request: SessionCreateRequest,
        *,
        client_key: str = "unknown",
        preview_patches: dict | None = None,
        isolated: bool = False,
    ) -> SessionCreateResponse:
        self._remember_running_loop()
        client_key = self._admission.normalize_client_key(client_key)
        await self._reserve_session_create(client_key)
        committed = False

        def build_runtime(request: SessionCreateRequest) -> RuntimeSession:
            rack = self._resolve_rack(request, preview_patches=preview_patches, isolated=isolated)
            default_midi = INTERNAL_LOOPBACK_ID if isolated else self._resolve_default_midi_input_id()

            renderer_options = self._renderer_options
            if renderer_options is None and request.renderer_mode == "auto":
                renderer_options = self._render_release.options(
                    request.browser_settings, parallel_batch_frames=request.parallel_batch_frames)
            runtime = RuntimeSession(
                session_id=str(uuid4()),
                engine_config=request.engine_config,
                instruments=rack.instruments,
                sample_assets=rack.assets,
                audio_graph=rack.graph,
                mixer=rack.mixer,
                preview_patches=preview_patches or {},
                midi_input=default_midi,
                worker=create_realtime_renderer(
                    gen_audio_assets_dir=str(self._settings.gen_audio_assets_dir),
                    csound_performance_logging=self._settings.csound_performance_logging,
                    **({"renderer_options": renderer_options} if renderer_options is not None else {}),
                ),
            )
            if renderer_options is not None and renderer_options.policy.mode != "single":
                runtime.renderer_controller = runtime.worker
            self._performance_runtime.initialize(runtime)
            return runtime

        try:
            runtime = await asyncio.to_thread(build_runtime, request)
            async with self._lock:
                self._sessions[runtime.session_id] = runtime
                self._admission.commit_session(runtime.session_id, client_key)
                self._session_last_activity[runtime.session_id] = time.monotonic()
                self._schedule_session_idle_expiry_unlocked(runtime.session_id)
                committed = True
        finally:
            if not committed:
                await self._release_session_create_reservation(client_key)

        await self._publish(
            runtime.session_id,
            "session_created",
            {"patch_id": runtime.patch_id, "instrument_count": len(runtime.instruments)},
        )

        return SessionCreateResponse(
            session_id=runtime.session_id,
            patch_id=runtime.patch_id,
            instruments=runtime.instruments,
            state=runtime.state,
        )

    async def validate_session_instruments(
        self,
        request: SessionInstrumentValidationRequest,
    ) -> SessionInstrumentValidationResponse:
        self._remember_running_loop()
        return await asyncio.to_thread(self._validate_session_instruments, request)

    def _validate_session_instruments(
        self, request: SessionInstrumentValidationRequest
    ) -> SessionInstrumentValidationResponse:
        return self._resolve_rack(request).validation()

    def _resolve_rack(
        self, request: SessionCreateRequest | SessionInstrumentValidationRequest, *,
        preview_patches: dict | None = None, isolated: bool = False,
    ) -> _ResolvedRack:
        resolver = SessionInstrumentResolver(self._patch_service, preview_patches)
        assignments = resolver.resolve_request(request) if isinstance(request, SessionCreateRequest) else request.instruments
        if isolated and any(i.patch_id not in (preview_patches or {}) for i in assignments):
            raise HTTPException(status_code=422, detail="Missing private preview patch")
        instruments = resolver.normalize(assignments)
        try:
            assets = self._verify_sample_assets(instruments, request.sample_assets)
            targets = [resolver.compile_target(i, assets) for i in instruments]
            graph, mixer = normalize_audio_inputs(targets, request.audio_graph, request.mixer, [i.level for i in assignments])
            automatic = automatic_channels(instruments, graph, mixer)
            for instrument in instruments:
                if instrument.id in automatic:
                    instrument._automatic_channel = automatic[instrument.id]
            if graph is None:
                return _ResolvedRack(instruments, assets, None, mixer, None, resolve_audio_routes(targets))
            # normalize_audio_inputs rejects mixed inputs before converting legacy
            # Level and routes. Only the explicit graph should survive conversion.
            if request.audio_graph is None:
                instruments = [i.model_copy(update={"effect_routes": [], "effect_source_ids": []}) for i in instruments]
            resolved = ResolvedMixerGraph(targets, graph)
            self._validate_mixer_keys(resolved.manifest(), mixer)
            return _ResolvedRack(instruments, assets, graph, mixer, resolved, [])
        except CompilationError as exc:
            raise HTTPException(status_code=422, detail=exc.detail()) from exc

    def _verify_sample_assets(self, instruments, assets):
        from backend.app.models.sample_player import resolve_sample_manifest
        from backend.app.services.sample_asset_service import verify_sample_assets

        try:
            used = resolve_sample_manifest((instrument.sample_map for instrument in instruments), assets)
            if used:
                verify_sample_assets(used, self._compiler_service.gen_asset_service)
            return used
        except ValueError as error:
            raise CompilationError([str(error)]) from error

    def sample_stored_names(self) -> set[str]:
        return {name for runtime in tuple(self._sessions.values()) for asset in runtime.sample_assets.values()
                for name in (asset.source.stored_name, asset.playback.stored_name)}

    async def list_sessions(self) -> list[SessionInfo]:
        self._remember_running_loop()
        async with self._lock:
            sessions = list(self._sessions.values())
        return [self._session_info(runtime) for runtime in sessions]

    async def get_session(self, session_id: str) -> SessionInfo:
        self._remember_running_loop()
        runtime = await self._get_session(session_id)
        return self._session_info(runtime)

    async def validate_session_event_ws_connect(self, session_id: str, *, client_key: str = "unknown") -> None:
        self._remember_running_loop()
        client_key = self._admission.normalize_client_key(client_key)
        async with self._lock:
            self._admission.validate_event_ws_connect(client_key, now=time.monotonic())
            if session_id not in self._sessions:
                raise HTTPException(status_code=404, detail=f"Session '{session_id}' not found")

    async def frontend_connected(self, session_id: str, connection_id: str) -> None:
        self._remember_running_loop()
        async with self._lock:
            if session_id not in self._sessions or self._sessions[session_id].closing:
                return
            self._touch_session_activity_unlocked(session_id)
            self._cancel_frontend_auto_stop_task_unlocked(session_id)
            self._connections.add_frontend(session_id, connection_id)
            self._reset_frontend_heartbeat_watchdog_unlocked(session_id, connection_id)

    async def frontend_heartbeat(self, session_id: str, connection_id: str) -> None:
        self._remember_running_loop()
        async with self._lock:
            if session_id not in self._sessions:
                return
            if not self._connections.contains_frontend(session_id, connection_id):
                return
            self._touch_session_activity_unlocked(session_id)
            self._reset_frontend_heartbeat_watchdog_unlocked(session_id, connection_id)

    async def frontend_disconnected(self, session_id: str, connection_id: str) -> None:
        self._remember_running_loop()
        await self._drop_frontend_connection(session_id, connection_id, immediate_stop=False, reason="disconnect")

    @staticmethod
    def _validate_mixer_keys(manifest, mixer):
        from backend.app.services.compiler_mixer import validate_mixer_assignments
        try:
            validate_mixer_assignments(manifest, mixer)
        except CompilationError as error:
            raise HTTPException(status_code=422, detail=error.detail()) from error

    async def get_mixer(self, session_id: str) -> dict:
        runtime = await self._get_session(session_id)
        return {"mixer": runtime.mixer.model_dump(by_alias=True), "revision": runtime.mixer_revision,
                "automation": runtime.worker.performance_controllers.mixer.snapshot()}

    async def update_mixer(self, session_id: str, update: MixerUpdate) -> dict:
        runtime = await self._get_session(session_id)
        async with runtime.lifecycle_lock:
            self._assert_session_open(runtime)
            if runtime.audio_graph is None:
                raise HTTPException(status_code=409, detail="This session has no performance mixer.")
            if runtime.compile_artifact:
                manifest = runtime.compile_artifact.manifest
            else:
                resolver = SessionInstrumentResolver(self._patch_service, runtime.preview_patches)
                def resolve():
                    targets = [resolver.compile_target(i) for i in runtime.instruments]
                    return ResolvedMixerGraph(targets, runtime.audio_graph).manifest()
                manifest = await asyncio.to_thread(resolve)
            if update.revision is not None and update.revision != runtime.mixer_revision:
                raise HTTPException(status_code=409, detail="Mixer revision is stale.")
            strips, sends = dict(runtime.mixer.strips), dict(runtime.mixer.sends)
            for identity, changes in update.strips.items():
                previous = strips.get(identity, MixerStrip())
                strips[identity] = previous.model_copy(update={key: getattr(changes, key) for key in changes.model_fields_set})
            send_ids = {r["id"] for r in manifest["routes"] if r["kind"] == "send"}
            for identity, changes in update.sends.items():
                previous = sends.get(identity, MixerSend(gainDb=None if identity in send_ids else 0))
                sends[identity] = previous.model_copy(update={key: getattr(changes, key) for key in changes.model_fields_set})
            midi_channel = update.midi_channel if "midi_channel" in update.model_fields_set else runtime.mixer.midi_channel
            state = MixerState(strips=strips, sends=sends, midiChannel=midi_channel)
            self._validate_mixer_keys(manifest, state)
            had_mappings = runtime.mixer.has_cc_assignments
            automatic = automatic_channels(runtime.instruments, runtime.audio_graph, state)
            changed = {i.id: automatic[i.id] for i in runtime.instruments
                       if i.id in automatic and i.controller_midi_channel == "auto"
                       and i.controller_channel != automatic[i.id]}
            controllers = runtime.worker.performance_controllers
            if automatic and midi_channel != runtime.mixer.midi_channel:
                controllers = await self._ensure_performance_controllers(runtime)

            def apply_mixer():
                if midi_channel != runtime.mixer.midi_channel and automatic:
                    controllers.follow_mixer(automatic)
                runtime.mixer = state
                runtime.mixer_revision += 1
                if had_mappings or state.has_cc_assignments:
                    controllers.mixer.configure(manifest, state, touched={(t.id, t.parameter) for t in update.touched})
                else:
                    runtime.worker.queue_mixer_controls(mixer_control_values(manifest, state))
                return {}

            coordinated = {}
            # Capture music and generation together so a concurrent edit cannot be overwritten.
            with runtime.configuration_lock:
                current = runtime.sequencer_request
                revision = runtime.configuration_revision
            if changed and current and any(t.automation_target and t.automation_target.instrument_id in changed
                                           for t in current.controller_tracks):
                # Retarget the playing configuration, preserving even in-progress previews.
                request = current.model_copy(update={"expected_generation": revision,
                    "controller_tracks": [
                        t.model_copy(update={"target_channels": [changed[t.automation_target.instrument_id]]})
                        if t.automation_target and t.automation_target.instrument_id in changed else t
                        for t in current.controller_tracks]})
                proposed = [i.model_copy() for i in runtime.instruments]
                for item in proposed:
                    if item.id in changed:
                        item._automatic_channel = changed[item.id]
                coordinated = await self._apply_controller_routing(runtime, request, proposed, apply_mixer)
            elif changed and runtime.state == SessionState.RUNNING:
                await asyncio.to_thread(runtime.worker.run_at_render_boundary, apply_mixer)
            else:
                apply_mixer()
        await self._publish_controller_changes(runtime)
        return {**await self.get_mixer(session_id), **coordinated}

    async def _apply_controller_routing(self, runtime, request, proposed, commit, mappings=None):
        """Prepare away from audio, then switch CC receivers and their lanes at the same boundary."""
        with runtime.configuration_lock:
            self._check_configuration_revision(runtime, request)
            generation = runtime.configuration_generation, runtime.arpeggiator_generation
        validate_automation_routing(request, proposed, mappings)
        prepared = await self._preparation.prepare(
            request, self._performance_runtime.controller_default_channels(runtime),
            self._ensure_sequencer(runtime).transposition_pairs())
        await self._prepare_singers(runtime, request, prepared, generation[0])
        snapshot = await asyncio.to_thread(request.model_copy, deep=True)

        def apply():
            with runtime.configuration_lock:
                self._check_configuration_revision(runtime, request)
                if generation != (runtime.configuration_generation, runtime.arpeggiator_generation):
                    raise HTTPException(status_code=409, detail="Configuration changed during controller routing.")
                suspended = validate_automation_routing(request, proposed, mappings)
                result = commit()
                runtime.configuration_generation += 1
                self._configure_lane_output(runtime, request)
                self._ensure_sequencer(runtime).apply_prepared(prepared, suspended_automation=suspended)
                runtime.sequencer_request = snapshot
                self._ensure_midi_router(runtime).configure(request.arpeggiators, tempo_bpm=request.timing.tempo_bpm,
                                                           prepared=prepared.prepared_arpeggiators)
                runtime.configuration_revision += 1
                return {**result, "configuration_generation": runtime.configuration_revision}

        return await asyncio.to_thread(runtime.worker.run_at_render_boundary, apply)

    async def _ensure_performance_controllers(self, runtime, resolver=None):
        state = runtime.worker.performance_controllers
        if not state.configured:
            resolver = resolver or SessionInstrumentResolver(self._patch_service, runtime.preview_patches)
            def resolve():
                return controller_manifest_for_targets([resolver.compile_target(i) for i in runtime.instruments])
            try:
                manifest = await asyncio.to_thread(resolve)
                state.configure(runtime.instruments, manifest)
            except CompilationError as error:
                raise HTTPException(status_code=422, detail=error.detail()) from error
        return state

    async def get_performance_controllers(self, session_id, assignment_id=None):
        runtime = await self._get_session(session_id)
        async with runtime.lifecycle_lock:
            state = await self._ensure_performance_controllers(runtime)
            try:
                return state.snapshot(assignment_id)
            except KeyError as error:
                raise HTTPException(status_code=404, detail="Unknown rack instrument.") from error

    @staticmethod
    def _check_configuration_revision(runtime, request):
        # Caller holds configuration_lock. A pending or failed preparation must
        # never expose its token alongside an older committed snapshot.
        if request.expected_generation is not None and request.expected_generation != runtime.configuration_revision:
            raise HTTPException(status_code=409, detail="Sequencer configuration changed. Refresh the runtime snapshot.")

    @staticmethod
    def _configure_lane_output(runtime, request):
        gate = runtime.worker.lane_output
        gate.configure(request)
        if request.lane_output is not None and request.lane_output.revision > gate.revision:
            gate.apply(request.lane_output.revision, {key: value.model_dump() for key, value in request.lane_output.lanes.items()})

    async def patch_performance_controllers(self, session_id, assignment_id, update):
        runtime = await self._get_session(session_id)
        async with runtime.lifecycle_lock:
            self._assert_session_open(runtime)
            resolver = SessionInstrumentResolver(self._patch_service, runtime.preview_patches)
            state = await self._ensure_performance_controllers(runtime, resolver)
            if runtime.state == SessionState.RUNNING:
                assignment = next((item for item in runtime.instruments if item.id == assignment_id), None)
                if assignment is None:
                    raise HTTPException(status_code=404, detail="Unknown rack instrument.")
                target = await asyncio.to_thread(resolver.compile_target, assignment)
                definitions = controller_definitions(target.patch.graph, strict=False)
                bindings = state.bindings.get(assignment_id, {})
                if set(bindings) != {d.node_id for d in definitions} or any(d.error or any(
                        bindings[d.node_id].get(key) != getattr(d, key)
                        for key in ("controller_type", "min", "max", "default", "scale", "update_mode")) for d in definitions):
                    raise HTTPException(status_code=409, detail="Controller definitions changed; restart the rack.")
            try:
                def apply_controls():
                    return state.update(assignment_id, update.values, update.midi_ccs, update.revisions,
                                        midi_revisions=update.midi_revisions, initial_revisions=update.initial_revisions,
                                        controller_midi_channel=update.controller_midi_channel,
                                        channel_revision=update.channel_revision)
                if update.sequencer_config is not None:
                    request = SessionSequencerConfigRequest.model_validate(update.sequencer_config)
                    assignment = next((item for item in runtime.instruments if item.id == assignment_id), None)
                    if assignment is None:
                        raise KeyError(assignment_id)
                    proposed = [i.model_copy(update={"controller_midi_channel": update.controller_midi_channel})
                                if i.id == assignment_id and update.controller_midi_channel is not None else i
                                for i in runtime.instruments]
                    mappings = {**assignment.performance_controller_midi_ccs}
                    for node, cc in update.midi_ccs.items():
                        if cc is None:
                            mappings.pop(node, None)
                        else:
                            mappings[node] = cc
                    result = await self._apply_controller_routing(
                        runtime, request, proposed, apply_controls, {assignment_id: mappings})

                else:
                    mapped = set(update.midi_ccs)
                    if update.controller_midi_channel is not None:
                        mapped.update(state.bindings.get(assignment_id, {}))
                    if mapped and runtime.sequencer and runtime.sequencer.has_automation_mapping(assignment_id, mapped):
                        raise ValueError("Changing an automated mapping requires the coordinated sequencer configuration.")
                    result = (await asyncio.to_thread(runtime.worker.run_at_render_boundary, apply_controls)
                              if update.controller_midi_channel is not None and runtime.state == SessionState.RUNNING
                              else apply_controls())
            except KeyError as error:
                raise HTTPException(status_code=404, detail="Unknown rack instrument.") from error
            except ControllerRevisionConflict as error:
                raise HTTPException(status_code=409, detail={"snapshot": state.snapshot(assignment_id)}) from error
            except CompilationError as error:
                raise HTTPException(status_code=422, detail=error.detail()) from error
            except ValueError as error:
                raise HTTPException(status_code=422, detail=str(error)) from error
            if runtime.state != SessionState.RUNNING:
                runtime.compile_artifact = None
                runtime.state = SessionState.IDLE
            await self._publish_controller_changes(runtime)
            return result

    async def update_performance_controllers(self, session_id: str, assignment_id: str, values: dict[str, float]) -> dict:
        runtime = await self._get_session(session_id)
        async with runtime.lifecycle_lock:
            self._assert_session_open(runtime)
            return await self._update_performance_controllers(runtime, assignment_id, values)

    async def _update_performance_controllers(self, runtime: RuntimeSession, assignment_id: str, values: dict[str, float]) -> dict:
        assignment = next((item for item in runtime.instruments if item.id == assignment_id), None)
        if assignment is None:
            raise HTTPException(status_code=404, detail="Unknown rack instrument.")
        resolver = SessionInstrumentResolver(self._patch_service, runtime.preview_patches)
        target = await asyncio.to_thread(resolver.compile_target, assignment)
        try:
            definitions = controller_definitions(target.patch.graph)
            normalized = validate_controller_values(definitions, values)
        except CompilationError as error:
            raise HTTPException(status_code=422, detail=error.detail()) from error
        if runtime.state == SessionState.RUNNING:
            bindings = runtime.compile_artifact.manifest.get("performanceControllers", {}).get(assignment_id, {})
            if set(bindings) != {d.node_id for d in definitions} or any(
                bindings[d.node_id].get(key) != getattr(d, key)
                for d in definitions for key in ("controller_type", "min", "max", "default", "scale", "update_mode")
            ):
                raise HTTPException(status_code=409, detail="Controller definitions changed; restart the rack.")
        state = await self._ensure_performance_controllers(runtime, resolver)
        if assignment.performance_controller_values == normalized and not state.snapshot(assignment_id)["live_nodes"]:
            return {"values": normalized}
        if runtime.state == SessionState.RUNNING:
            runtime.worker.queue_control_channels({
                binding["channel"]: normalized.get(node_id, binding["default"])
                for node_id, binding in bindings.items()
            })
        else:
            runtime.compile_artifact = None
            runtime.state = SessionState.IDLE
        if runtime.state != SessionState.RUNNING:
            state.configure(runtime.instruments, {**state.bindings, assignment_id: controller_bindings(target, assignment_id, definitions=definitions)})
        state.update(assignment_id, normalized, replace=True)
        await self._publish_controller_changes(runtime)
        return {"values": normalized}

    async def _publish_controller_changes(self, runtime: RuntimeSession) -> None:
        mixer = runtime.worker.performance_controllers.mixer.snapshot(drain=True)
        if mixer:
            await self._publish(runtime.session_id, "mixer_automation", {**mixer, "mixer_revision": runtime.mixer_revision})
        changes = runtime.worker.performance_controllers.drain()
        if changes:
            await self._publish(runtime.session_id, "performance_controllers", changes)

    async def update_dx7_preview(self, session_id: str, assignment_id: str, voice: str | None):
        runtime = await self._get_session(session_id)
        async with runtime.lifecycle_lock:
            self._assert_session_open(runtime)
            if runtime.state != SessionState.RUNNING:
                raise HTTPException(409, "Start the instruments to preview a DX7 voice.")
            if assignment_id not in runtime.compile_artifact.manifest.get("dx7Preview", ()):
                raise HTTPException(404, "Unknown DX7 rack instrument.")
            try:
                data = node_voice({"voice": voice}) if voice is not None else None
            except ValueError as error:
                raise HTTPException(422, str(error)) from error
            writes = {preview_channel(assignment_id, "", "dx7_active"): float(data is not None)}
            if data is not None:
                writes.update({preview_channel(assignment_id, "", key): float(data[i])
                               for i, key in enumerate(DX7_PREVIEW_KEYS)})
            runtime.worker.queue_control_channels(writes)

    async def update_fm6_preview(self, session_id, assignment_id, node_id, values):
        runtime = await self._get_session(session_id)
        async with runtime.lifecycle_lock:
            self._assert_session_open(runtime)
            if runtime.state != SessionState.RUNNING:
                raise HTTPException(status_code=409, detail="Start audition to edit the sounding FM voice.")
            nodes = runtime.compile_artifact.manifest.get("fm6Preview", {}).get(assignment_id, {})
            if node_id not in nodes:
                raise HTTPException(status_code=404, detail="Unknown FM preview node.")
            try:
                writes = preview_writes(assignment_id, node_id, nodes[node_id], values)
            except ValueError as error:
                raise HTTPException(status_code=422, detail=str(error)) from error
            runtime.worker.queue_control_channels(writes)

    async def compile_session(self, session_id: str) -> CompileResponse:
        self._remember_running_loop()
        runtime = await self._get_session(session_id)
        async with runtime.lifecycle_lock:
            self._assert_session_open(runtime)
            if runtime.worker.is_running:
                raise HTTPException(status_code=409, detail="Stop the session before compiling it.")
            return await self._compile_runtime(runtime)

    async def _compile_runtime(self, runtime: RuntimeSession) -> CompileResponse:
        generation = runtime.lifecycle_generation
        def compile_artifact():
            resolver = SessionInstrumentResolver(self._patch_service, runtime.preview_patches)
            assets = self._verify_sample_assets(runtime.instruments, runtime.sample_assets)
            targets = [resolver.compile_target(assignment, assets) for assignment in runtime.instruments]
            rack_dx7 = []
            for target in targets:
                if target.patch.id in runtime.preview_patches:
                    target.fm6_preview = preview_values(target.patch)
                elif any(node.opcode == "fm_dx7" for node in target.patch.graph.nodes):
                    target.dx7_rack_preview = True
                    rack_dx7.append(target.assignment_id)
            artifact = self._compiler_service.compile_patch_bundle(
                targets=targets,
                engine_config=runtime.engine_config,
                midi_input=self._resolve_runtime_midi_backend_selector(runtime),
                rtmidi_module=self._settings.default_rtmidi_module,
                audio_graph=runtime.audio_graph,
                mixer=runtime.mixer,
            )
            fm6 = {target.assignment_id: target.fm6_preview for target in targets if target.fm6_preview}
            if fm6:
                artifact.manifest["fm6Preview"] = fm6
            if runtime.renderer_controller is not None:
                runtime.renderer_controller.prepare(self._compiler_service, targets, runtime.audio_graph, runtime.mixer, artifact, engine_config=runtime.engine_config)
            if rack_dx7:
                artifact.manifest["dx7Preview"] = rack_dx7
            return artifact

        try:
            artifact = await asyncio.to_thread(compile_artifact)
        except CompilationError as error:
            self._check_lifecycle_generation(runtime, generation)
            runtime.state = SessionState.ERROR
            await self._publish(runtime.session_id, "compile_failed", {"errors": " | ".join(error.diagnostics)})
            raise HTTPException(status_code=422, detail=error.detail()) from error

        self._check_lifecycle_generation(runtime, generation)
        runtime.compile_artifact = artifact
        runtime.worker.performance_controllers.configure(runtime.instruments, artifact.manifest.get("performanceControllers", {}))
        runtime.state = SessionState.COMPILED

        await self._publish(runtime.session_id, "compiled", {"diagnostics": len(artifact.diagnostics)})
        controllers = runtime.worker.performance_controllers
        if any(controllers.bindings.values()):
            await self._publish(runtime.session_id, "performance_controllers", controllers.snapshot())

        return CompileResponse(
            session_id=runtime.session_id,
            state=runtime.state,
            orc=artifact.orc,
            csd=artifact.csd,
            diagnostics=artifact.diagnostics,
            manifest=artifact.manifest,
        )

    async def start_session(self, session_id: str) -> SessionActionResponse:
        self._remember_running_loop()
        runtime = await self._get_session(session_id)
        async with runtime.lifecycle_lock:
            self._assert_session_open(runtime)
            return await self._start_runtime(runtime)

    async def _start_runtime(self, runtime: RuntimeSession) -> SessionActionResponse:
        if runtime.failure_pending:
            raise HTTPException(status_code=409, detail="Renderer failure cleanup is still in progress.")
        if not runtime.worker.is_running:
            runtime.lifecycle_generation += 1
        generation = runtime.lifecycle_generation
        self._check_lifecycle_generation(runtime, generation)
        if not runtime.compile_artifact or (runtime.state != SessionState.RUNNING and
                (runtime.audio_graph is not None or runtime.sample_assets or runtime.compile_artifact.manifest.get("performanceControllers"))):
            await self._compile_runtime(runtime)

        assert runtime.compile_artifact is not None
        was_running = runtime.state == SessionState.RUNNING

        try:
            self._check_lifecycle_generation(runtime, generation)
            start_options = {}
            if runtime.renderer_controller is not None:
                start_options["expected_generation"] = runtime.renderer_controller.start_generation
            self._render_admission.reserve_single(runtime.worker)
            result = await asyncio.to_thread(runtime.worker.start,
                runtime.compile_artifact.csd,
                midi_input=self._resolve_runtime_midi_backend_selector(runtime),
                rtmidi_module=self._settings.default_rtmidi_module,
                **start_options,
            )
        except Exception as exc:
            # The parallel facade retains its own lease if native cleanup fails.
            if runtime.renderer_controller is None and not runtime.worker.is_running:
                self._render_admission.release(runtime.worker)
            self._check_lifecycle_generation(runtime, generation)
            runtime.state = SessionState.ERROR
            await self._publish(runtime.session_id, "start_failed", {"error": str(exc)})
            raise HTTPException(status_code=500, detail=f"Failed to start session: {exc}") from exc

        if generation != runtime.lifecycle_generation or runtime.closing or runtime.stopping:
            await self._stop_worker(runtime)
            self._check_lifecycle_generation(runtime, generation)
        if getattr(runtime.worker, "singer_bus", None) is not None and not was_running:
            self._ensure_sequencer(runtime).singer_bus = runtime.worker.singer_bus
            if runtime.sequencer_request is not None:
                try:
                    await self._prepare_session_configuration(runtime, runtime.sequencer_request.model_copy(update={"expected_generation": None}))
                except Exception:
                    await self._stop_worker(runtime)
                    raise
        runtime.state = SessionState.RUNNING
        if not was_running:
            runtime.sample_previews.clear()
            runtime.cloud_tempo = 0 if 'vcs_cloud_bpm' in runtime.compile_artifact.orc else None
        if runtime.audio_graph is not None and not was_running:
            runtime.worker.configure_mixer(runtime.compile_artifact.manifest,
                mixer_control_values(runtime.compile_artifact.manifest, runtime.mixer))
            if runtime.mixer.has_cc_assignments or runtime.worker.performance_controllers.mixer.routes:
                manifest = runtime.compile_artifact.manifest
                runtime.worker.performance_controllers.mixer.configure(manifest, runtime.mixer, reset=True)
        runtime.started_at = datetime.now(timezone.utc)

        await self._publish(
            runtime.session_id,
            "started",
            {
                "backend": result.backend,
                "detail": result.detail,
                "midi_input": runtime.midi_input or self._settings.default_midi_device,
                "audio_mode": result.audio_mode,
                **({"renderer": runtime.renderer_controller.renderer_diagnostics} if runtime.renderer_controller is not None else {}),
            },
        )
        if runtime.worker.runtime_ksmps > 32:
            await self._publish(
                runtime.session_id,
                "runtime_warning",
                {"detail": f"Runtime ksmps={runtime.worker.runtime_ksmps} may quantize live MIDI timing."},
            )

        return SessionActionResponse(
            session_id=runtime.session_id,
            state=runtime.state,
            detail=result.detail,
        )

    async def stop_session(self, session_id: str, *, only_if_disconnected: str | None = None) -> SessionActionResponse:
        self._remember_running_loop()
        runtime = await self._get_session(session_id)
        if only_if_disconnected is not None:
            # Grace-period cleanup lets a reconnect win while lifecycle work is
            # pending. Explicit Stop below must instead cancel Start immediately.
            async with runtime.lifecycle_lock:
                self._assert_session_open(runtime)
                async with self._lock:
                    connected = (self._connections.has_browser_controller(session_id)
                        if only_if_disconnected == "browser_clock_controller_disconnect"
                        else self._connections.has_frontend(session_id))
                    if connected:
                        return SessionActionResponse(session_id=session_id, state=runtime.state, detail="Reconnected")
                    # A reload drops two sockets. The first expiry can finish
                    # stopping the engine while the other waits for this lock.
                    if not runtime.worker.is_running:
                        return SessionActionResponse(session_id=session_id, state=runtime.state, detail="Already stopped")
                    logger.info("Auto-stopping session '%s' after frontend loss (%s)", session_id, only_if_disconnected)
                    runtime.stop_requests += 1
                    runtime.stopping = True
                    self._cancel_runtime_operations(runtime)
                try:
                    return await self._stop_runtime(runtime)
                finally:
                    runtime.stop_requests -= 1
                    runtime.stopping = runtime.stop_requests > 0
        async with self._lock:
            runtime.stop_requests += 1
            runtime.stopping = True
            self._cancel_runtime_operations(runtime)
        try:
            async with runtime.lifecycle_lock:
                self._assert_session_open(runtime)
                return await self._stop_runtime(runtime)
        finally:
            runtime.stop_requests -= 1
            runtime.stopping = runtime.stop_requests > 0

    async def _stop_worker(self, runtime: RuntimeSession):
        detail = await asyncio.to_thread(runtime.worker.stop)
        if runtime.singer_playback is not None:
            playback, runtime.singer_playback = runtime.singer_playback, None
            await asyncio.to_thread(playback.close)
        if runtime.sequencer is not None:
            runtime.sequencer.singer_bus = None
        self._render_admission.release(runtime.worker)
        return detail

    async def _stop_runtime(self, runtime: RuntimeSession) -> SessionActionResponse:
        session_id = runtime.session_id
        runtime.live_midi_activity.reset()
        self._invalidate_configuration(runtime)
        await self._disconnect_browser_clock_controller(
            session_id,
            detail="Session stopped.",
            close_code=4001,
            close_reason="session_stopped",
        )
        if runtime.sequencer is not None:
            runtime.sequencer.stop()
        if runtime.midi_router is not None:
            runtime.midi_router.shutdown()
        detail = await self._stop_worker(runtime)
        runtime.worker.performance_controllers.restore(all_sources=True)
        await self._publish_controller_changes(runtime)
        runtime.state = SessionState.COMPILED if runtime.compile_artifact else SessionState.IDLE

        await self._publish(runtime.session_id, "stopped", {"detail": detail})

        return SessionActionResponse(session_id=runtime.session_id, state=runtime.state, detail=detail)

    async def panic_session(self, session_id: str) -> SessionActionResponse:
        self._remember_running_loop()
        runtime = await self._get_session(session_id)
        self._invalidate_configuration(runtime)
        if runtime.midi_router is not None:
            runtime.midi_router.panic()
        detail = await asyncio.to_thread(runtime.worker.panic)
        runtime.live_midi_activity.reset()
        await self._notify_live_input_activity(runtime, activity=False, reset=True)

        await self._publish(runtime.session_id, "panic", {"detail": detail})

        return SessionActionResponse(session_id=runtime.session_id, state=runtime.state, detail=detail)

    async def claim_browser_clock_controller(
        self,
        session_id: str,
        connection_id: str,
        request: BrowserClockClaimControllerRequest,
        *,
        send_json: BrowserClockSendJson,
        close: BrowserClockClose,
    ) -> dict[str, object]:
        self._remember_running_loop()
        runtime = await self._get_session(session_id)
        self._assert_browser_clock_mode(runtime)
        if not runtime.worker.is_running:
            raise HTTPException(status_code=409, detail="Session must be running before claiming browser-clock control.")
        validate_browser_clock_claim_budget(request)

        previous: BrowserClockControllerLease | None = None
        lease = BrowserClockControllerLease(
            connection_id=connection_id,
            sample_rate=request.audio_context_sample_rate,
            queue_low_water_frames=request.queue_low_water_frames,
            queue_high_water_frames=request.queue_high_water_frames,
            max_blocks_per_request=request.max_blocks_per_request,
            send_json=send_json,
            close=close,
        )

        async with self._lock:
            self._assert_session_open(runtime)
            if runtime.stopping or not runtime.worker.is_running:
                raise HTTPException(status_code=409, detail="Session is stopping.")
            self._cancel_browser_clock_auto_stop_task_unlocked(session_id)
            previous = self._connections.replace_browser_controller(session_id, lease)

        if previous is not None and previous.connection_id != connection_id:
            try:
                await previous.send_json(
                    {
                        "type": "controller_revoked",
                        "reason": "A newer browser claimed controller ownership for this session.",
                    }
                )
            except Exception:
                logger.exception("Failed to notify previous browser-clock controller for session '%s'", session_id)
            try:
                await previous.close(4002, "controller_revoked")
            except Exception:
                logger.exception("Failed to close previous browser-clock controller for session '%s'", session_id)

        sequencer = self._ensure_sequencer(runtime)
        return {
            "type": "stream_config",
            "live_input_held": runtime.live_midi_activity.held,
            "engine_sample_rate": runtime.worker.runtime_sample_rate,
            "ksmps": runtime.worker.runtime_ksmps,
            "channels": 2,
            "target_sample_rate": request.audio_context_sample_rate,
            "engine_sample_cursor": runtime.worker.render_sample_cursor,
            "queue_low_water_frames": request.queue_low_water_frames,
            "queue_high_water_frames": request.queue_high_water_frames,
            "max_blocks_per_request": request.max_blocks_per_request,
            "server_monotonic_ns": time.perf_counter_ns(),
            "timing_report_interval_ms": BROWSER_TIMING_REPORT_INTERVAL_MS,
            "engine_ksmps_latency_frames": runtime.worker.runtime_ksmps,
            "sequencer_status": self._status_with_arpeggiators(runtime, sequencer.status()).model_dump(mode="json"),
        }

    async def release_browser_clock_controller(self, session_id: str, connection_id: str) -> None:
        self._remember_running_loop()
        runtime = await self._get_session(session_id)
        self._assert_browser_clock_mode(runtime)

        should_schedule_auto_stop = False
        async with self._lock:
            lease = self._connections.remove_browser_controller(
                session_id,
                connection_id=connection_id,
            )
            if lease is None:
                return
            self._schedule_browser_clock_auto_stop_task_unlocked(
                session_id=session_id,
                delay_seconds=self._settings.frontend_disconnect_grace_seconds,
            )
            should_schedule_auto_stop = True

        if should_schedule_auto_stop:
            logger.info(
                "Browser-clock controller disconnected for session '%s'; scheduling auto-stop.",
                session_id,
            )

    async def browser_clock_manual_midi(
        self,
        session_id: str,
        connection_id: str,
        request: BrowserClockManualMidiRequest,
        *,
        server_received_ns: int | None = None,
    ) -> None:
        self._remember_running_loop()
        runtime, lease = await self.require_browser_clock_controller(session_id, connection_id)
        event_server_received_ns = server_received_ns or time.perf_counter_ns()
        consume_browser_clock_manual_midi_token(
            lease,
            now_server_ns=event_server_received_ns,
            burst=self._settings.browser_clock_manual_midi_burst,
            rate_per_second=self._settings.browser_clock_manual_midi_rate_per_second,
        )
        if request.event_perf_ms is not None and not math.isfinite(request.event_perf_ms):
            raise HTTPException(status_code=422, detail="Browser-clock manual MIDI event_perf_ms must be finite.")
        target_engine_sample, mapped_backend_monotonic_ns, sync_stale = self._target_engine_sample_for_browser_event(
            runtime=runtime,
            lease=lease,
            event_perf_ms=request.event_perf_ms,
            now_server_ns=event_server_received_ns,
        )
        validate_browser_clock_manual_midi_horizon(
            current_sample=runtime.worker.render_sample_cursor,
            target_engine_sample=target_engine_sample,
            max_future_samples=self._browser_clock_manual_midi_max_future_samples(runtime),
        )
        if request.midi.type == "note_on":
            lease.last_note_on_client_perf_ms = request.event_perf_ms
            lease.last_note_on_server_received_ns = event_server_received_ns
            lease.last_note_on_mapped_server_ns = mapped_backend_monotonic_ns
            lease.last_note_on_sync_stale = sync_stale
        await self._queue_session_midi_event(
            runtime,
            request.midi,
            source="browser_manual",
            target_engine_sample=target_engine_sample,
            event_perf_ms=request.event_perf_ms,
            mapped_backend_monotonic_ns=mapped_backend_monotonic_ns,
            sync_stale=sync_stale,
        )

    async def browser_clock_timing_report(
        self,
        session_id: str,
        connection_id: str,
        request: BrowserClockTimingReportRequest,
        *,
        server_received_ns: int | None = None,
    ) -> None:
        self._remember_running_loop()
        _runtime, lease = await self.require_browser_clock_controller(session_id, connection_id)
        validate_browser_clock_timing_budget(lease, request)
        server_now_ns = server_received_ns or time.perf_counter_ns()
        lease.timing_mapping.update(
            remote_timestamp_ns=int(round(request.client_perf_ms * 1_000_000.0)),
            server_timestamp_ns=server_now_ns,
        )
        lease.latest_client_perf_ms = request.client_perf_ms
        lease.latest_audio_context_time_s = request.audio_context_time_s
        lease.latest_queued_frames = request.queued_frames
        lease.latest_pending_render_frames = request.pending_render_frames
        lease.latest_underrun_count = request.underrun_count
        lease.latest_report_sample_rate = request.sample_rate
        lease.latest_clock_sync_offset_ns = request.clock_sync_offset_ns
        lease.latest_clock_sync_rtt_ms = request.clock_sync_rtt_ms
        lease.last_timing_report_server_ns = server_now_ns

    async def browser_clock_release_controller(
        self,
        session_id: str,
        connection_id: str,
        _request: BrowserClockReleaseControllerRequest,
    ) -> None:
        self._remember_running_loop()
        await self.release_browser_clock_controller(session_id, connection_id)

    async def browser_clock_start_sequencer(
        self,
        session_id: str,
        connection_id: str,
        request: BrowserClockSequencerStartControlRequest,
    ) -> dict[str, object]:
        self._remember_running_loop()
        await self.require_browser_clock_controller(session_id, connection_id)
        status = await self.start_session_sequencer(
            session_id,
            SessionSequencerStartRequest(
                config=request.config,
                position_step=request.position_step,
                arranger_active=request.arranger_active,
            ),
        )
        return self._browser_clock_sequencer_status_message(
            request_id=request.request_id,
            action=request.type,
            status=status,
        )

    async def browser_clock_command_sequencer(
        self,
        session_id: str,
        connection_id: str,
        request: BrowserClockSequencerCommandRequest,
    ) -> dict[str, object]:
        self._remember_running_loop()
        await self.require_browser_clock_controller(session_id, connection_id)
        if request.type == "sequencer_stop":
            status = await self.stop_session_sequencer(session_id)
        elif request.type == "sequencer_rewind":
            status = await self.rewind_session_sequencer_cycle(session_id)
        else:
            status = await self.forward_session_sequencer_cycle(session_id)
        return self._browser_clock_sequencer_status_message(
            request_id=request.request_id,
            action=request.type,
            status=status,
        )

    async def browser_clock_queue_pad(
        self,
        session_id: str,
        connection_id: str,
        request: BrowserClockQueuePadControlRequest,
    ) -> dict[str, object]:
        self._remember_running_loop()
        await self.require_browser_clock_controller(session_id, connection_id)
        status = await self.queue_session_sequencer_pad(
            session_id,
            request.track_id,
            SessionSequencerQueuePadRequest(pad_index=request.pad_index),
        )
        return self._browser_clock_sequencer_status_message(
            request_id=request.request_id,
            action=request.type,
            status=status,
        )

    async def require_browser_clock_controller(
        self,
        session_id: str,
        connection_id: str,
    ) -> tuple[RuntimeSession, BrowserClockControllerLease]:
        runtime = await self._get_session(session_id)
        self._assert_browser_clock_mode(runtime)

        async with self._lock:
            lease = self._connections.browser_controller(session_id)
        if lease is None or lease.connection_id != connection_id:
            raise HTTPException(status_code=409, detail="This browser is not the active controller for the session.")
        return runtime, lease

    async def render_browser_clock_audio(
        self,
        session_id: str,
        connection_id: str,
        request: BrowserClockRequestRenderRequest,
        *,
        server_received_ns: int | None = None,
    ) -> tuple[dict[str, object], bytes]:
        self._remember_running_loop()
        runtime, lease = await self.require_browser_clock_controller(session_id, connection_id)
        generation = runtime.lifecycle_generation
        render_options = ({"expected_generation": runtime.renderer_controller.start_generation}
                          if runtime.renderer_controller is not None else {})
        if not runtime.worker.browser_clock_ready and runtime.worker.backend != "mock":
            raise HTTPException(status_code=409, detail="Browser-clock audio is not ready for this session.")

        request_received_ns = server_received_ns or time.perf_counter_ns()
        if request.block_count > lease.max_blocks_per_request:
            raise HTTPException(
                status_code=422,
                detail=(
                    "Browser-clock render request exceeds the active controller block budget "
                    f"({lease.max_blocks_per_request})."
                ),
            )
        block_count = request.block_count
        sequencer = self._ensure_sequencer(runtime)
        router = self._ensure_midi_router(runtime)
        initial_transport_subunit, _initial_running = sequencer.render_transport_state()

        def _before_block(_block_index: int, block_start_sample: int | None = None) -> None:
            tempo_bpm = sequencer.advance_render_block(
                sample_rate=runtime.worker.runtime_sample_rate,
                ksmps=runtime.worker.runtime_ksmps,
                block_start_sample=block_start_sample,
            )
            if runtime.cloud_tempo is not None and runtime.cloud_tempo != tempo_bpm:
                runtime.worker.queue_control_channels({"vcs_cloud_bpm": tempo_bpm})
                runtime.cloud_tempo = tempo_bpm
            start_sample = (
                runtime.worker.render_sample_cursor
                if block_start_sample is None
                else max(0, int(block_start_sample))
            )
            router.advance_render_block(
                block_start_sample=start_sample,
                block_end_sample=start_sample + max(1, runtime.worker.runtime_ksmps),
                sample_rate=max(1, runtime.worker.runtime_sample_rate),
                tempo_bpm=tempo_bpm,
            )

        render_started_ns = time.perf_counter_ns()
        try:
            render = await asyncio.to_thread(
                runtime.worker.render_blocks,
                block_count=block_count,
                target_sample_rate=lease.sample_rate,
                before_block=_before_block,
                **render_options,
            )
        except Exception as exc:
            if runtime.renderer_controller is not None and runtime.renderer_controller.fatal_error is not None:
                await self._fail_parallel_runtime(runtime, generation, str(exc))
            if isinstance(exc, ValueError):
                raise HTTPException(status_code=422, detail=str(exc)) from exc
            if isinstance(exc, RuntimeError):
                raise HTTPException(status_code=409, detail=str(exc)) from exc
            raise HTTPException(status_code=500, detail=f"Failed to render browser-clock audio: {exc}") from exc
        self._check_lifecycle_generation(runtime, generation)
        _, current_lease = await self.require_browser_clock_controller(session_id, connection_id)
        if current_lease is not lease:
            raise HTTPException(status_code=409, detail="Browser-clock controller changed during rendering.")
        render_completed_ns = time.perf_counter_ns()
        await self._publish_controller_changes(runtime)
        final_transport_subunit, _final_running = sequencer.render_transport_state()
        transport_events = sequencer.drain_render_transport_events(
            engine_sample_start=render.engine_sample_start,
            engine_sample_end=render.engine_sample_end,
        )
        transport_events.extend(router.drain_render_status_events())
        timeline_segments, serialized_transport_events = self._browser_clock_transport_timeline(
            engine_sample_start=render.engine_sample_start,
            engine_sample_end=render.engine_sample_end,
            engine_sample_rate=render.engine_sample_rate,
            target_frame_count=render.target_frame_count,
            initial_transport_subunit=initial_transport_subunit,
            final_transport_subunit=final_transport_subunit,
            transport_events=transport_events,
        )

        return (
            {
                "type": "render_chunk",
                "chunk_id": str(uuid4()),
                "engine_block_count": render.block_count,
                "engine_sample_start": render.engine_sample_start,
                "engine_sample_end": render.engine_sample_end,
                "engine_sample_rate": render.engine_sample_rate,
                "target_sample_rate": render.target_sample_rate,
                "target_frame_count": render.target_frame_count,
                "channels": render.channels,
                "timeline_segments": timeline_segments,
                "transport_events": serialized_transport_events,
                "mixer_meters": runtime.worker.drain_mixer_meters(),
                "telemetry": self._browser_clock_render_telemetry(
                    lease=lease,
                    request=request,
                    server_received_ns=request_received_ns,
                    server_render_start_ns=render_started_ns,
                    server_render_end_ns=render_completed_ns,
                ),
            },
            render.pcm_f32le,
        )

    async def _fail_parallel_runtime(self, runtime, generation, detail):
        if generation != runtime.lifecycle_generation or runtime.closing or runtime.stopping:
            return
        # Invalidate pending render/prepare work before any await. Do not splice
        # a replacement engine into a partially advanced stream.
        self._cancel_runtime_operations(runtime)
        failed_generation = runtime.lifecycle_generation
        runtime.failure_pending = True
        runtime.state = SessionState.ERROR
        try:
            async with runtime.lifecycle_lock:
                if failed_generation != runtime.lifecycle_generation or runtime.closing or runtime.stopping:
                    return
                if runtime.sequencer is not None:
                    runtime.sequencer.stop()
                if runtime.midi_router is not None:
                    runtime.midi_router.shutdown()
                runtime.live_midi_activity.reset()
                diagnostics = runtime.renderer_controller.renderer_diagnostics
                await self._disconnect_browser_clock_controller(runtime.session_id, detail=detail,
                    close_code=4005, close_reason="renderer_failed")
                try:
                    await self._stop_worker(runtime)
                finally:
                    runtime.state = SessionState.ERROR
                    await self._publish(runtime.session_id, "renderer_failed", {"detail": detail, "renderer": diagnostics})
        finally:
            runtime.failure_pending = False

    @staticmethod
    def _browser_clock_transport_timeline(
        *,
        engine_sample_start: int,
        engine_sample_end: int,
        engine_sample_rate: int,
        target_frame_count: int,
        initial_transport_subunit: int,
        final_transport_subunit: int,
        transport_events: list[Any],
    ) -> tuple[list[dict[str, int]], list[dict[str, object]]]:
        return BrowserClockRuntimeCoordinator.transport_timeline(
            engine_sample_start=engine_sample_start,
            engine_sample_end=engine_sample_end,
            engine_sample_rate=engine_sample_rate,
            target_frame_count=target_frame_count,
            initial_transport_subunit=initial_transport_subunit,
            final_transport_subunit=final_transport_subunit,
            transport_events=transport_events,
        )

    async def register_host_midi_bridge(
        self,
        connection_id: str,
        request: HostMidiRegisterRequest,
    ) -> dict[str, object]:
        self._remember_running_loop()
        async with self._lock:
            replacement_host_ids = self._host_midi_bridges.register(connection_id, request)

        for host_id in replacement_host_ids:
            self._midi_service.remove_host_inputs(host_id=host_id)
            await self._reset_host_live_input(host_id)

        return {
            "type": "host_registered",
            "host_id": request.host_id,
            "server_monotonic_ns": time.perf_counter_ns(),
            "protocol_version": request.protocol_version,
        }

    async def host_midi_clock_sync(
        self,
        connection_id: str,
        request: HostMidiClockSyncRequest,
    ) -> dict[str, object]:
        self._remember_running_loop()
        lease = await self._require_host_midi_bridge(connection_id)
        server_monotonic_ns = time.perf_counter_ns()
        lease.timing_mapping.update(
            remote_timestamp_ns=request.client_monotonic_ns,
            server_timestamp_ns=server_monotonic_ns,
        )
        return {
            "type": "clock_sync",
            "host_id": lease.host_id,
            "server_monotonic_ns": server_monotonic_ns,
        }

    async def host_midi_device_inventory(
        self,
        connection_id: str,
        request: HostMidiDeviceInventoryRequest,
    ) -> dict[str, object]:
        self._remember_running_loop()
        lease = await self._require_host_midi_bridge(connection_id)
        devices = request.devices
        if any(device.host_id != lease.host_id for device in devices):
            raise HTTPException(422, "Inventory host ID does not match the registered host.")
        self._midi_service.replace_host_inputs(host_id=lease.host_id, devices=devices)
        lease.device_ids = {device.id for device in devices}
        for runtime in list(self._sessions.values()):
            async with runtime.host_midi_lock:
                if runtime.live_midi_activity.source == lease.source and runtime.midi_input not in lease.device_ids:
                    await self._release_host_input(runtime)
        return {
            "type": "device_inventory_ack",
            "host_id": lease.host_id,
            "device_count": len(devices),
        }

    async def host_midi_overflow(self, connection_id: str, request: HostMidiOverflowRequest) -> dict[str, object]:
        lease = await self._require_host_midi_bridge(connection_id)
        await self._reset_host_live_input(lease.host_id, source=lease.source)
        return {"type": "host_input_reset", "host_id": lease.host_id, "dropped_events": request.dropped_events}

    async def host_midi_events(
        self,
        connection_id: str,
        request: HostMidiEventsRequest,
    ) -> None:
        self._remember_running_loop()
        if not request.events:
            return

        lease = await self._require_host_midi_bridge(connection_id)
        async with self._lock:
            sessions_by_device: dict[str, list[tuple[RuntimeSession, BrowserClockControllerLease | None]]] = {}
            for runtime in self._sessions.values():
                if not runtime.worker.is_running or not runtime.midi_input:
                    continue
                sessions_by_device.setdefault(runtime.midi_input, []).append(
                    (runtime, self._connections.browser_controller(runtime.session_id))
                )

        active_runtimes: dict[str, RuntimeSession] = {}
        for event in request.events:
            targets = sessions_by_device.get(event.device_id)
            if not targets:
                continue

            now_server_ns = time.perf_counter_ns()
            mapped_backend_monotonic_ns: int | None = None
            sync_stale = False
            if event.timestamp_ns is not None:
                mapped_backend_monotonic_ns, sync_stale = lease.timing_mapping.map_to_server_time(
                    event.timestamp_ns,
                    now_server_ns=now_server_ns,
                )
                if mapped_backend_monotonic_ns is None:
                    sync_stale = True

            midi_request = self._session_midi_request_from_bytes(event.midi)
            if midi_request is None:
                continue

            for runtime, controller_lease in targets:
                async with runtime.host_midi_lock:
                    if runtime.midi_input != event.device_id or event.device_id not in lease.device_ids:
                        continue
                    if runtime.live_midi_activity.source not in (None, lease.source):
                        await self._release_host_input(runtime)
                    runtime.live_midi_activity.record(midi_request, lease.host_id, lease.source)
                    active_runtimes[runtime.session_id] = runtime
                    target_engine_sample = self._target_engine_sample_for_mapped_event(
                        runtime=runtime,
                        lease=controller_lease,
                        mapped_backend_monotonic_ns=mapped_backend_monotonic_ns,
                        now_server_ns=now_server_ns,
                    )
                    await self._queue_session_midi_event(
                        runtime,
                        midi_request,
                        source=lease.source,
                        target_engine_sample=target_engine_sample,
                        mapped_backend_monotonic_ns=mapped_backend_monotonic_ns,
                        sync_stale=sync_stale,
                    )

        # Coalesce a host batch into one activity notification per session.
        for runtime in active_runtimes.values():
            await self._notify_live_input_activity(runtime, activity=True)

    async def _notify_live_input_activity(self, runtime: RuntimeSession, *, activity: bool, reset: bool = False) -> None:
        controller = self._connections.browser_controller(runtime.session_id)
        if controller is not None:
            try:
                await controller.send_json({"type": "live_input_activity", "activity": activity,
                    "held": runtime.live_midi_activity.held, "reset": reset})
            except Exception:
                # Notification failure must not interrupt MIDI delivery or host cleanup.
                logger.debug("Browser live-input notification failed for %s", runtime.session_id, exc_info=True)

    async def _reset_host_live_input(self, host_id: str, *, source: str | None = None) -> None:
        previous = [(r, r.live_midi_activity.source) for r in self._sessions.values()
                    if r.live_midi_activity.host_id == host_id and (not source or r.live_midi_activity.source == source)]
        for runtime, previous_source in previous:
            async with runtime.host_midi_lock:
                if runtime.live_midi_activity.source == previous_source:
                    await self._release_host_input(runtime)

    async def _release_host_input(self, runtime: RuntimeSession) -> None:
        source = runtime.live_midi_activity.source
        if source:
            def release():
                if runtime.midi_router:
                    runtime.midi_router.release_external_source(source, runtime.worker.render_sample_cursor)
                runtime.worker.release_midi_source(source)
            await asyncio.to_thread(runtime.worker.run_at_render_boundary, release)
        runtime.live_midi_activity.reset()
        await self._notify_live_input_activity(runtime, activity=False)

    async def release_host_midi_bridge(self, connection_id: str) -> None:
        self._remember_running_loop()
        async with self._lock:
            lease = self._host_midi_bridges.release(connection_id)
        if lease is None:
            return
        self._midi_service.remove_host_inputs(host_id=lease.host_id)
        await self._reset_host_live_input(lease.host_id, source=lease.source)

    async def sample_preview(self, session_id: str, assignment_id: str, request: SamplePreviewRequest) -> None:
        runtime = await self._get_session(session_id)
        async with runtime.lifecycle_lock:
            self._assert_session_open(runtime)
            binding = next((row for row in runtime.instruments if row.id == assignment_id), None)
            if binding is None:
                raise HTTPException(status_code=404, detail="Unknown rack instrument.")
            source = f"sample-preview:{assignment_id}:{request.gesture}"
            previous = runtime.sample_previews.get(assignment_id)
            if request.action == "stop":
                if previous == source:
                    runtime.sample_previews.pop(assignment_id, None)
                    runtime.worker.cancel_sample_sources({source})
                return
            if not runtime.worker.is_running:
                raise HTTPException(status_code=409, detail="Start the instrument engine to preview samples.")
            if not binding.sample_map or request.note not in {entry.note for entry in binding.sample_map.entries}:
                raise HTTPException(status_code=422, detail="This note has no assigned sample.")
            if previous == source:
                return
            if not runtime.worker.enqueue_timestamped_midi(
                [0x90 + binding.midi_channel - 1, request.note, 100], source=source
            ):
                raise HTTPException(status_code=409, detail="Sample preview queue is full.")
            runtime.sample_previews[assignment_id] = source
            if previous:
                runtime.worker.cancel_sample_sources({previous})

    async def send_midi_event(self, session_id: str, request: SessionMidiEventRequest) -> SessionActionResponse:
        self._remember_running_loop()
        runtime = await self._get_session(session_id)
        if not runtime.worker.is_running:
            raise HTTPException(status_code=409, detail="Session must be running to receive MIDI events.")

        detail = await self._queue_session_midi_event(runtime, request, source="internal_api")

        return SessionActionResponse(session_id=runtime.session_id, state=runtime.state, detail=detail)

    async def start_configuration_compiler(self) -> None:
        self._render_admission.register_preparer(self._preparation)
        try:
            await self._preparation.start()
        except BaseException:
            self._render_admission.release_preparer(self._preparation)
            raise

    async def shutdown(self) -> None:
        for runtime in list(self._sessions.values()):
            runtime.closing = True
            self._cancel_runtime_operations(runtime)
        await self._preparation.close()
        self._render_admission.release_preparer(self._preparation)
        for runtime in list(self._sessions.values()):
            if runtime.sequencer is not None:
                runtime.sequencer.shutdown()
            await self._stop_worker(runtime)
        tasks = [*self._session_idle_tasks.values(), *self._frontend_auto_stop_tasks.values(),
                 *self._browser_clock_auto_stop_tasks.values(),
                 *(task for group in self._frontend_heartbeat_watchdogs.values() for task in group.values())]
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)

    def _invalidate_configuration(self, runtime: RuntimeSession) -> None:
        with runtime.configuration_lock:
            runtime.configuration_generation += 1
            runtime.arpeggiator_generation += 1
            runtime.device_transport_epoch += 1
        self._preparation.invalidate(runtime.session_id)

    def _cancel_runtime_operations(self, runtime: RuntimeSession) -> None:
        runtime.lifecycle_generation += 1
        self._invalidate_configuration(runtime)
        if runtime.renderer_controller is not None:
            runtime.renderer_controller.request_stop()

    @staticmethod
    def _check_lifecycle_generation(runtime, generation):
        if generation != runtime.lifecycle_generation or runtime.closing or runtime.stopping:
            raise HTTPException(status_code=409, detail="Session operation cancelled by Stop or deletion.")

    async def _prepare_singers(self, runtime, request, prepared, generation):
        bus = getattr(runtime.worker, "singer_bus", None)
        resolved = {(a.id, a.midi_channel) for a in runtime.instruments if a.id}
        if bus is None or not any(t.midi_channel in bus.refs and prepared.score_bindings.get(t.track_id) in resolved
                                  and any(p.vocals for p in t.pads) for t in request.score_tracks):
            return
        if generation != runtime.configuration_generation:
            raise SupersededConfigurationError()
        if runtime.singer_playback is None:
            runtime.singer_playback = SoloPlayback(runtime.session_id, bus, assets=self.singer_assets)
        try:
            await asyncio.to_thread(runtime.singer_playback.prepare, prepared, request, runtime.instruments,
                                    lambda: generation == runtime.configuration_generation)
        except (ValueError, RendererError) as exc:
            detail = f"Singer preparation failed · {str(exc).rstrip('.')}."
            raise HTTPException(status_code=422, detail=detail) from exc

    async def _prepare_session_configuration(
        self, runtime: RuntimeSession, request: SessionSequencerConfigRequest,
        *, start: bool = False, position: int | None = None, seek: bool = False, arranger_active: bool | None = None,
        device_command: SessionDeviceTransportRequest | None = None,
        device_generation: tuple[str, int, int] | None = None,
    ) -> SessionSequencerStatus:
        try:
            validate_automation_routing(request, runtime.instruments)
        except ValueError as error:
            raise HTTPException(status_code=422, detail=str(error)) from error
        with runtime.configuration_lock:
            self._check_configuration_revision(runtime, request)
            arpeggiator_generation = runtime.arpeggiator_generation
            runtime.configuration_generation += 1
            generation = runtime.configuration_generation
        sequencer = self._ensure_sequencer(runtime)

        async def apply(prepared):
            snapshot = await asyncio.to_thread(request.model_copy, deep=True)
            def at_boundary():
                with runtime.configuration_lock:
                    if generation != runtime.configuration_generation:
                        raise SupersededConfigurationError()
                    if request.expected_generation is not None and (
                        arpeggiator_generation != runtime.arpeggiator_generation or
                        request.expected_generation != runtime.configuration_revision
                    ):
                        raise SupersededConfigurationError()
                    if device_generation and not self._device_command_current(runtime, device_generation):
                        raise SupersededConfigurationError()
                    if device_command:
                        self._validate_device_transport(device_command, request)
                        sequencer.sources.activate()
                    if start and arranger_active:
                        sequencer.clear_auditions()
                        self._ensure_midi_router(runtime).clear_auditions()
                    suspended = validate_automation_routing(request, runtime.instruments)
                    self._configure_lane_output(runtime, request)
                    status = sequencer.apply_prepared(prepared, position_step=position if seek else None,
                                                     device_command=device_command is not None,
                                                     suspended_automation=suspended)
                    runtime.sequencer_request = snapshot if arpeggiator_generation == runtime.arpeggiator_generation else None
                    if arpeggiator_generation == runtime.arpeggiator_generation:
                        self._ensure_midi_router(runtime).configure(request.arpeggiators, tempo_bpm=request.timing.tempo_bpm, prepared=prepared.prepared_arpeggiators)
                    runtime.configuration_revision += 1
                    if device_command:
                        return self._apply_device_transport(runtime, device_command)
                    if start:
                        if not sequencer._running:
                            runtime.worker.performance_controllers.restore()
                        status = sequencer.start(position)
                    if (start or seek) and not sequencer.sources.active:
                        router = self._ensure_midi_router(runtime)
                        router.set_transport(beat=status.transport_subunit / TRANSPORT_SUBUNITS_PER_BEAT,
                            running=router.arranger_running if arranger_active is None else arranger_active,
                            bar_beats=status.timing.meter_numerator)
                    return self._status_with_arpeggiators(runtime, status)
            return await asyncio.to_thread(runtime.worker.run_at_render_boundary, at_boundary)

        self._render_admission.register_preparer(self._preparation)
        try:
            if getattr(runtime.worker, "singer_bus", None) is not None:
                # Do not hold the shared sequencer compiler dispatcher during synthesis.
                prepared = await self._preparation.prepare(
                    request, self._performance_runtime.controller_default_channels(runtime), sequencer.transposition_pairs())
                await self._prepare_singers(runtime, request, prepared, generation)
                return await apply(prepared)
            return await self._preparation.submit(
                runtime.session_id, request, self._performance_runtime.controller_default_channels(runtime), apply, pinned_pairs=sequencer.transposition_pairs(),
            )
        except SupersededConfigurationError as exc:
            raise HTTPException(status_code=409, detail="Sequencer update superseded or session stopped.") from exc
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        except HTTPException:
            raise
        except Exception as exc:
            logger.exception("Sequencer preparation failed")
            raise HTTPException(status_code=500, detail="Failed to prepare sequencer configuration.") from exc

    async def configure_session_sequencer(
        self,
        session_id: str,
        request: SessionSequencerConfigRequest,
    ) -> SessionSequencerStatus:
        self._remember_running_loop()
        runtime = await self._get_session(session_id)
        status = await self._prepare_session_configuration(runtime, request)

        await self._publish(
            runtime.session_id,
            "sequencer_configured",
            {
                "tempo_bpm": status.timing.tempo_bpm,
                "step_count": status.step_count,
                "tracks": len(status.tracks),
            },
        )
        return status

    async def configure_session_arpeggiators(
        self,
        session_id: str,
        request: SessionArpeggiatorConfigRequest,
    ) -> tuple[int, list[SessionArpeggiatorStatus]]:
        self._remember_running_loop()
        runtime = await self._get_session(session_id)

        with runtime.configuration_lock:
            runtime.arpeggiator_generation += 1
            generation = runtime.arpeggiator_generation
        try:
            from backend.app.services.clip_transposition import prepare_arpeggiators
            prepared_arpeggiators = await asyncio.to_thread(prepare_arpeggiators, request.arpeggiators)
            def configure_at_boundary():
                with runtime.configuration_lock:
                    if generation != runtime.arpeggiator_generation:
                        raise HTTPException(status_code=409, detail="Arpeggiator edit superseded.")
                    router = self._ensure_midi_router(runtime)
                    router.configure(request.arpeggiators, tempo_bpm=request.tempo_bpm, prepared=prepared_arpeggiators)
                    runtime.sequencer_request = None
                    runtime.configuration_revision += 1
                    return runtime.configuration_revision, router.status()
            status = await asyncio.to_thread(runtime.worker.run_at_render_boundary, configure_at_boundary)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

        await self._publish(
            runtime.session_id,
            "arpeggiators_configured",
            {
                "tempo_bpm": request.tempo_bpm,
                "arpeggiators": len(status),
            },
        )
        return status

    async def command_session_arpeggiator(self, session_id: str, arpeggiator_id: str,
                                          request: ArpeggiatorCommand) -> list[SessionArpeggiatorStatus]:
        runtime = await self._get_session(session_id)
        def command_at_boundary():
            router = self._ensure_midi_router(runtime)
            router.command(arpeggiator_id, request)
            return router.status()
        try:
            return await asyncio.to_thread(runtime.worker.run_at_render_boundary, command_at_boundary)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

    async def set_session_arranger_active(self, session_id: str, active: bool) -> SessionSequencerStatus:
        runtime = await self._get_session(session_id)
        if not active:
            with runtime.configuration_lock:
                runtime.arpeggiator_generation += 1
        def at_boundary():
            self._ensure_sequencer(runtime).clear_auditions(stop=not active)
            self._ensure_midi_router(runtime).clear_auditions(stop=not active)
            status = self._ensure_sequencer(runtime).status()
            self._ensure_midi_router(runtime).set_transport(beat=status.transport_subunit / TRANSPORT_SUBUNITS_PER_BEAT,
                running=active, bar_beats=status.timing.meter_numerator)
            return self._status_with_arpeggiators(runtime, status)
        return await asyncio.to_thread(runtime.worker.run_at_render_boundary, at_boundary)

    async def start_session_sequencer(
        self,
        session_id: str,
        request: SessionSequencerStartRequest,
    ) -> SessionSequencerStatus:
        self._remember_running_loop()
        runtime = await self._get_session(session_id)
        if not runtime.worker.is_running:
            await self.start_session(session_id)

        if request.config is not None:
            status = await self._prepare_session_configuration(runtime, request.config, start=True, position=request.position_step, arranger_active=request.arranger_active)
        else:
            with runtime.configuration_lock:
                generation = runtime.configuration_generation

            def start_at_boundary():
                with runtime.configuration_lock:
                    if generation != runtime.configuration_generation:
                        raise HTTPException(status_code=409, detail="Sequencer start superseded.")
                    if request.arranger_active:
                        self._ensure_sequencer(runtime).clear_auditions()
                        self._ensure_midi_router(runtime).clear_auditions()
                    if not self._ensure_sequencer(runtime)._running:
                        runtime.worker.performance_controllers.restore()
                    status = self._ensure_sequencer(runtime).start(request.position_step)
                    self._ensure_midi_router(runtime).set_transport(beat=status.transport_subunit / TRANSPORT_SUBUNITS_PER_BEAT,
                        running=request.arranger_active, bar_beats=status.timing.meter_numerator)
                    return self._status_with_arpeggiators(runtime, status)

            status = await asyncio.to_thread(
                runtime.worker.run_at_render_boundary,
                start_at_boundary,
            )

        await self._publish(
            runtime.session_id,
            "sequencer_started",
            {
                "tempo_bpm": status.timing.tempo_bpm,
                "step_count": status.step_count,
            },
        )
        return status

    async def seek_session_sequencer(
        self, session_id: str, request: SessionSequencerSeekRequest,
    ) -> SessionSequencerStatus:
        self._remember_running_loop()
        runtime = await self._get_session(session_id)
        return await self._prepare_session_configuration(
            runtime, request.config, position=request.position_step, seek=True,
        )

    async def stop_session_sequencer(self, session_id: str) -> SessionSequencerStatus:
        self._remember_running_loop()
        runtime = await self._get_session(session_id)
        self._invalidate_configuration(runtime)
        sequencer = self._ensure_sequencer(runtime)
        if runtime.sample_assets:
            config = sequencer._config
            if config is not None:
                identities = [key for key, track in config.tracks.items() if not sequencer.sources.active or
                              sequencer.sources.is_arrangement(track)]
                runtime.worker.cancel_sample_sources({f"lane:{key}" for key in identities})
            self._ensure_midi_router(runtime).cancel_arrangement_samples()
        def stop_at_boundary():
            status = sequencer.stop()
            runtime.worker.performance_controllers.restore()
            return status
        status = await asyncio.to_thread(runtime.worker.run_at_render_boundary, stop_at_boundary)
        await self._publish_controller_changes(runtime)
        self._ensure_midi_router(runtime).clear_auditions(stop=True)
        self._ensure_midi_router(runtime).stop_source_transport()
        self._ensure_midi_router(runtime).set_transport(beat=status.transport_subunit / TRANSPORT_SUBUNITS_PER_BEAT, running=False)
        status = self._status_with_arpeggiators(runtime, status)

        await self._publish(runtime.session_id, "sequencer_stopped", {"cycle": status.cycle})
        return status

    @staticmethod
    def _validate_device_transport(request: SessionDeviceTransportRequest, config: SessionSequencerConfigRequest):
        from backend.app.engine.lane_output import lane_id
        tracks = {t.track_id for t in [*config.tracks, *config.score_tracks, *config.controller_tracks]}
        targets = set(request.track_ids)
        if not targets.issubset(tracks):
            raise ValueError("Device track is not configured.")
        if targets:
            lanes = {lane_id(identity) for identity in targets}
            if len(lanes) != 1 or {identity for identity in tracks if lane_id(identity) in lanes} != targets:
                raise ValueError("Target one complete device, including all drummer rows.")
            if request.pad_index is not None and any(request.pad_index not in {p.pad_index for p in t.pads}
                    for t in [*config.tracks, *config.score_tracks, *config.controller_tracks] if t.track_id in targets):
                raise ValueError("Device pad is not configured.")
        if request.arpeggiator_id and not any(a.arpeggiator_id == request.arpeggiator_id and a.playback_mode == "arranger" for a in config.arpeggiators):
            raise ValueError("Device must be an Arranger-mode arpeggiator.")

    def _apply_device_transport(self, runtime: RuntimeSession, request: SessionDeviceTransportRequest):
        sequencer = self._ensure_sequencer(runtime)
        router = self._ensure_midi_router(runtime)
        if request.arpeggiator_id:
            router.source_uses_arrangement(request.arpeggiator_id)
        from backend.app.engine.lane_output import lane_id
        tracks = sequencer.sources.tracks()
        if request.track_ids:
            lanes = {lane_id(identity) for identity in request.track_ids}
            if len(lanes) != 1 or {identity for identity in tracks if lane_id(identity) in lanes} != set(request.track_ids):
                raise ValueError("Target one complete configured device, including all drummer rows.")
            if request.pad_index is not None and any(request.pad_index not in tracks[identity].pads for identity in request.track_ids):
                raise ValueError("Device pad is not configured.")
        identities = request.track_ids or ([request.arpeggiator_id] if request.arpeggiator_id else [
            identity for identity, track in tracks.items() if sequencer.sources.is_arrangement(track)])
        if request.arranger:
            identities = list(set(identities) | set(sequencer.audition_status()) | set(router.audition_status()) | {
                identity for identity, state in router._states.items()
                if state.config.playback_mode == "arranger" and state.config.pad_loop_enabled})
        runtime.worker.release_lane_events(identities)
        router.discard_future_lane_inputs(identities)
        if request.arranger and (request.action == "stop" or request.action == "play" and not sequencer.sources.resumes(request)):
            runtime.worker.performance_controllers.restore()
        status = sequencer.device_transport(request)
        return self._status_with_arpeggiators(runtime, status)

    @staticmethod
    def _device_command_current(runtime: RuntimeSession, token: tuple[str, int, int]) -> bool:
        key, generation, epoch = token
        return runtime.device_transport_epoch == epoch and runtime.device_transport_generations.get(key) == generation

    async def device_transport(self, session_id: str, request: SessionDeviceTransportRequest) -> SessionSequencerStatus:
        runtime = await self._get_session(session_id)
        from backend.app.engine.lane_output import lane_id
        key = "$arranger" if request.arranger else request.arpeggiator_id or lane_id(request.track_ids[0])
        with runtime.configuration_lock:
            self._check_configuration_revision(runtime, request.config or request)
            if request.arranger:
                runtime.device_transport_epoch += 1
            elif request.action == "stop":
                # A pending global Play must not re-enable this device after Stop.
                # Already sounding devices retain their current state.
                runtime.device_transport_generations["$arranger"] = runtime.device_transport_generations.get("$arranger", 0) + 1
            generation = runtime.device_transport_generations.get(key, 0) + 1
            runtime.device_transport_generations[key] = generation
            token = (key, generation, runtime.device_transport_epoch)
        if request.action == "play" and not runtime.worker.is_running:
            await self.start_session(session_id)
        if not self._device_command_current(runtime, token):
            raise HTTPException(status_code=409, detail="Device command superseded.")
        if request.config is not None:
            result = await self._prepare_session_configuration(runtime, request.config, device_command=request, device_generation=token)
            await self._publish_controller_changes(runtime)
            return result
        def at_boundary():
            with runtime.configuration_lock:
                if not self._device_command_current(runtime, token):
                    raise HTTPException(status_code=409, detail="Device command superseded.")
                self._check_configuration_revision(runtime, request)
                return self._apply_device_transport(runtime, request)
        try:
            result = await asyncio.to_thread(runtime.worker.run_at_render_boundary, at_boundary)
            await self._publish_controller_changes(runtime)
            return result
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

    async def browser_clock_device_transport(self, session_id: str, connection_id: str,
                                            request: BrowserClockDeviceTransportRequest) -> dict[str, object]:
        await self.require_browser_clock_controller(session_id, connection_id)
        status = await self.device_transport(session_id, request)
        return self._browser_clock_sequencer_status_message(request_id=request.request_id, action=request.type, status=status)

    async def set_lane_output(self, session_id: str, request: SessionLaneOutputRequest) -> SessionSequencerStatus:
        runtime = await self._get_session(session_id)
        def at_boundary():
            with runtime.configuration_lock:
                self._check_configuration_revision(runtime, request)
                return apply()

        def apply():
            gate = runtime.worker.lane_output
            previously_blocked = gate.blocked
            gate.apply(request.revision, {key: value.model_dump() for key, value in request.lanes.items()})
            if runtime.sample_assets:
                from backend.app.engine.lane_output import lane_id
                suppressed = gate.blocked - previously_blocked
                config = self._ensure_sequencer(runtime)._config
                identities = set(suppressed)
                if config:
                    identities.update(key for key in config.tracks if lane_id(key) in suppressed)
                runtime.worker.cancel_sample_sources({f"lane:{key}" for key in identities})
            self._ensure_midi_router(runtime).lane_output_changed()
            return self._status_with_arpeggiators(runtime, self._ensure_sequencer(runtime).status())
        try:
            status = await asyncio.to_thread(runtime.worker.run_at_render_boundary, at_boundary)
        except ValueError as exc:
            raise HTTPException(status_code=409 if "Stale" in str(exc) else 422, detail=str(exc)) from exc
        await self._publish(session_id, "lane_output", status.lane_output)
        return status

    async def browser_clock_lane_output(self, session_id: str, connection_id: str,
                                        request: BrowserClockLaneOutputRequest) -> dict[str, object]:
        await self.require_browser_clock_controller(session_id, connection_id)
        status = await self.set_lane_output(session_id, request)
        return self._browser_clock_sequencer_status_message(request_id=request.request_id, action=request.type, status=status)

    async def audition_session(self, session_id: str, request: SessionAuditionRequest) -> SessionSequencerStatus:
        runtime = await self._get_session(session_id)
        def at_boundary():
            with runtime.configuration_lock:
                self._check_configuration_revision(runtime, request)
                return apply()

        def apply():
            sequencer = self._ensure_sequencer(runtime)
            router = self._ensure_midi_router(runtime)
            before = router.audition_status() if request.arpeggiator_id else sequencer.audition_status()
            if request.arpeggiator_id:
                router.audition(request, transport_running=sequencer.status().running)
                if request.action in {"start", "preview_start", "workspace_start"}:
                    sequencer.start_audition_clock()
                status = sequencer.status()
            else:
                status = sequencer.audition(request)
            after = router.audition_status() if request.arpeggiator_id else sequencer.audition_status()
            identities = [request.arpeggiator_id] if request.arpeggiator_id else request.track_ids
            preview_changed = request.action == "preview_start" and any(
                after.get(identity, {}).get("preview_active") and not after[identity].get("queued") for identity in identities
            ) or request.action == "preview_end" and any(
                before.get(identity, {}).get("preview_active") and before[identity].get("preview_gesture") == request.gesture_id for identity in identities)
            workspace_changed = request.action == "workspace_start" and any(
                after.get(identity, {}).get("workspace_active") and not after[identity].get("workspace_queued") and not after[identity].get("preview_active")
                or before.get(identity, {}).get("preview_active") and not after.get(identity, {}).get("preview_active") for identity in identities
            ) or request.action == "workspace_end" and any(
                (before.get(identity, {}).get("workspace_active") or before.get(identity, {}).get("preview_active"))
                and before[identity].get("workspace_gesture") == request.gesture_id for identity in identities)
            if (preview_changed or workspace_changed) and before != after:
                if runtime.sample_assets:
                    runtime.worker.release_lane_events(identities, force_samples=False)
                else:
                    runtime.worker.release_lane_events(identities)
                router.discard_future_lane_inputs(identities)
            if request.action in {"stop", "preview_end", "workspace_end"} and sequencer._audition_standalone and not sequencer.audition_status() and not router.audition_status():
                status = sequencer.stop()
            if sequencer.sources.active:
                sequencer.sources.stop_if_idle()
                status = sequencer.status()
            return self._status_with_arpeggiators(runtime, status)
        try:
            return await asyncio.to_thread(runtime.worker.run_at_render_boundary, at_boundary)
        except ValueError as exc:
            raise HTTPException(status_code=409 if "Stale preview" in str(exc) else 422, detail=str(exc)) from exc

    async def browser_clock_audition(self, session_id: str, connection_id: str,
                                    request: BrowserClockAuditionRequest) -> dict[str, object]:
        await self.require_browser_clock_controller(session_id, connection_id)
        status = await self.audition_session(session_id, request)
        return self._browser_clock_sequencer_status_message(request_id=request.request_id, action=request.type, status=status)

    async def queue_session_sequencer_pad(
        self,
        session_id: str,
        track_id: str,
        request: SessionSequencerQueuePadRequest,
    ) -> SessionSequencerStatus:
        self._remember_running_loop()
        runtime = await self._get_session(session_id)
        sequencer = self._ensure_sequencer(runtime)
        try:
            status = sequencer.queue_pad(track_id, request.pad_index)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

        status = self._status_with_arpeggiators(runtime, status)
        await self._publish(
            runtime.session_id,
            "sequencer_pad_queued",
            {"track_id": track_id, "pad_index": request.pad_index},
        )
        return status

    async def rewind_session_sequencer_cycle(self, session_id: str) -> SessionSequencerStatus:
        self._remember_running_loop()
        runtime = await self._get_session(session_id)
        sequencer = self._ensure_sequencer(runtime)
        def rewind_at_boundary():
            status = sequencer.rewind_cycle()
            router = self._ensure_midi_router(runtime)
            router.transport_discontinuity(status.transport_subunit / TRANSPORT_SUBUNITS_PER_BEAT)
            return self._status_with_arpeggiators(runtime, status)

        status = await asyncio.to_thread(runtime.worker.run_at_render_boundary, rewind_at_boundary)

        await self._publish(
            runtime.session_id,
            "sequencer_cycle_rewound",
            {"cycle": status.cycle, "step": status.current_step, "running": status.running},
        )
        return status

    async def forward_session_sequencer_cycle(self, session_id: str) -> SessionSequencerStatus:
        self._remember_running_loop()
        runtime = await self._get_session(session_id)
        sequencer = self._ensure_sequencer(runtime)
        def forward_at_boundary():
            status = sequencer.forward_cycle()
            router = self._ensure_midi_router(runtime)
            router.transport_discontinuity(status.transport_subunit / TRANSPORT_SUBUNITS_PER_BEAT)
            return self._status_with_arpeggiators(runtime, status)

        status = await asyncio.to_thread(runtime.worker.run_at_render_boundary, forward_at_boundary)

        await self._publish(
            runtime.session_id,
            "sequencer_cycle_forwarded",
            {"cycle": status.cycle, "step": status.current_step, "running": status.running},
        )
        return status

    async def get_session_sequencer_status(self, session_id: str) -> SessionSequencerStatus:
        self._remember_running_loop()
        runtime = await self._get_session(session_id)
        sequencer = self._ensure_sequencer(runtime)
        return self._status_with_arpeggiators(runtime, sequencer.status())

    async def get_session_sequencer_configuration(self, session_id: str) -> dict:
        runtime = await self._get_session(session_id)
        with runtime.configuration_lock:
            generation = runtime.configuration_revision
            snapshot = runtime.sequencer_request
        config = await asyncio.to_thread(snapshot.model_dump, mode="json", exclude={"expected_generation"}) if snapshot is not None else None
        return {"generation": generation, "config": config}

    async def bind_midi_input(self, session_id: str, request: BindMidiInputRequest) -> SessionInfo:
        self._remember_running_loop()
        runtime = await self._get_session(session_id)

        try:
            resolved = self._midi_service.resolve_input(request.midi_input)
        except ValueError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

        async with runtime.host_midi_lock:
            if runtime.midi_input != resolved:
                await self._release_host_input(runtime)
                runtime.midi_input = resolved

        await self._publish(runtime.session_id, "midi_bound", {"midi_input": resolved})

        return self._session_info(runtime)

    async def delete_session(self, session_id: str) -> None:
        self._remember_running_loop()
        await self._delete_session_resources(
            session_id,
            detail="Session deleted.",
            close_code=4004,
            close_reason="session_deleted",
            event_type="session_deleted",
            missing_ok=False,
        )

    async def _delete_session_resources(
        self,
        session_id: str,
        *,
        detail: str,
        close_code: int,
        close_reason: str,
        event_type: str,
        missing_ok: bool,
    ) -> None:
        async with self._lock:
            runtime = self._sessions.get(session_id)
            if runtime is None:
                if missing_ok:
                    return
                raise HTTPException(status_code=404, detail=f"Session '{session_id}' not found")
            if runtime.cleanup_task is None or runtime.cleanup_task.done():
                runtime.closing = True
                self._cancel_runtime_operations(runtime)
                runtime.cleanup_task = asyncio.create_task(self._finish_session_cleanup(
                    runtime, detail=detail, close_code=close_code, close_reason=close_reason, event_type=event_type))
                # Observe failures even if all DELETE callers disconnect.
                runtime.cleanup_task.add_done_callback(lambda task: None if task.cancelled() else task.exception())
            task = runtime.cleanup_task
        await asyncio.shield(task)

    async def _finish_session_cleanup(self, runtime, *, detail, close_code, close_reason, event_type):
        session_id = runtime.session_id
        async with runtime.lifecycle_lock:
            self._invalidate_configuration(runtime)
            await self._disconnect_browser_clock_controller(
                session_id,
                detail=detail,
                close_code=close_code,
                close_reason=close_reason,
            )
            if runtime.sequencer is not None:
                runtime.sequencer.shutdown()
            if runtime.midi_router is not None:
                runtime.midi_router.shutdown()
            await self._stop_worker(runtime)

        heartbeat_tasks_to_cancel: list[asyncio.Task[None]] = []
        auto_stop_task_to_cancel: asyncio.Task[None] | None = None
        idle_task_to_cancel: asyncio.Task[None] | None = None
        async with self._lock:
            self._sessions.pop(session_id, None)
            self._admission.remove_session(session_id)
            self._session_last_activity.pop(session_id, None)
            heartbeat_tasks = self._frontend_heartbeat_watchdogs.pop(session_id, {})
            heartbeat_tasks_to_cancel = list(heartbeat_tasks.values())
            self._connections.clear_frontend(session_id)
            self._connections.remove_browser_controller(session_id)
            auto_stop_task_to_cancel = self._frontend_auto_stop_tasks.pop(session_id, None)
            browser_clock_auto_stop_task = self._browser_clock_auto_stop_tasks.pop(session_id, None)
            idle_task_to_cancel = self._session_idle_tasks.pop(session_id, None)
        for task in heartbeat_tasks_to_cancel:
            task.cancel()
        if auto_stop_task_to_cancel is not None:
            auto_stop_task_to_cancel.cancel()
        if browser_clock_auto_stop_task is not None:
            browser_clock_auto_stop_task.cancel()
        if idle_task_to_cancel is not None and idle_task_to_cancel is not asyncio.current_task():
            idle_task_to_cancel.cancel()

        await self._publish(session_id, event_type, {})

    async def _queue_session_midi_event(
        self,
        runtime: RuntimeSession,
        request: SessionMidiEventRequest,
        *,
        source: str,
        target_engine_sample: int | None = None,
        event_perf_ms: float | None = None,
        mapped_backend_monotonic_ns: int | None = None,
        sync_stale: bool = False,
    ) -> str:
        channel = request.channel - 1
        messages: list[list[int]] = []
        if request.type == "note_on":
            assert request.note is not None
            messages.append([0x90 + channel, request.note, request.velocity])
            detail = "note_on queued via engine:internal"
        elif request.type == "note_off":
            assert request.note is not None
            messages.append([0x80 + channel, request.note, 0])
            detail = "note_off queued via engine:internal"
        elif request.type == "control_change":
            assert request.controller is not None
            assert request.value is not None
            messages.append([0xB0 + channel, request.controller, request.value])
            detail = "control_change queued via engine:internal"
        else:
            messages.append([0xB0 + channel, 123, 0])
            # Preserve the pre-existing hard release for non-sampler synths.
            # For a sampler All Notes Off releases only the input gesture.
            sampler_channels = runtime.compile_artifact.manifest.get("sampleBindings", {}) if runtime.compile_artifact else {}
            target_channel = self._ensure_midi_router(runtime).target_channel_for_input(channel + 1) if sampler_channels else channel + 1
            if target_channel not in sampler_channels:
                messages.append([0xB0 + channel, 120, 0])
            detail = "all_notes_off queued via engine:internal"

        source_timestamp_ns = (
            None
            if event_perf_ms is None
            else int(round(max(0.0, event_perf_ms) * 1_000_000.0))
        )
        for message in messages:
            router = self._ensure_midi_router(runtime)
            source_context = MidiSourceContext(
                source_id=request.source_id,
                external_source=source if source.startswith("host_bridge:") else None,
                sample_owner=source if source.startswith("host_bridge:") else None,
                scale_root=request.source_scale_root,
                mode=request.source_mode,
            )
            queued = router.route_message(
                message,
                source=source,
                target_engine_sample=target_engine_sample,
                delivery_delay_seconds=None,
                source_timestamp_ns=source_timestamp_ns,
                mapped_backend_monotonic_ns=mapped_backend_monotonic_ns,
                sync_stale=sync_stale,
                source_context=source_context,
            )
            if queued:
                continue
            await self._publish(
                runtime.session_id,
                "runtime_warning",
                {"detail": "Engine MIDI input queue rejected new MIDI events."},
            )
            raise HTTPException(status_code=409, detail="Engine MIDI input queue rejected new MIDI events.")

        payload: dict[str, str | int | float | bool | None] = {
            "type": request.type,
            "channel": request.channel,
            "output": "engine:internal",
        }
        if request.note is not None:
            payload["note"] = request.note
        if request.type == "note_on":
            payload["velocity"] = request.velocity
        if request.type == "control_change":
            payload["controller"] = request.controller
            payload["value"] = request.value
        if sync_stale:
            payload["sync_stale"] = True

        await self._publish(runtime.session_id, "midi_event", payload)
        return detail

    def _target_engine_sample_for_browser_event(
        self,
        *,
        runtime: RuntimeSession,
        lease: BrowserClockControllerLease,
        event_perf_ms: float | None,
        now_server_ns: int | None = None,
    ) -> tuple[int, int | None, bool]:
        return self._browser_clock_runtime.target_engine_sample_for_browser_event(
            runtime=runtime,
            lease=lease,
            event_perf_ms=event_perf_ms,
            now_server_ns=now_server_ns or time.perf_counter_ns(),
        )

    @staticmethod
    def _assert_session_open(runtime: RuntimeSession) -> None:
        if runtime.closing:
            raise HTTPException(status_code=409, detail="Session is being deleted.")

    async def _get_session(self, session_id: str) -> RuntimeSession:
        async with self._lock:
            runtime = self._sessions.get(session_id)
            if runtime is not None:
                self._assert_session_open(runtime)
                self._touch_session_activity_unlocked(session_id)
        if not runtime:
            raise HTTPException(status_code=404, detail=f"Session '{session_id}' not found")
        return runtime

    async def get_engine_stats(self, session_id: str) -> EngineStats:
        # Observation must not prolong an idle session or hold lifecycle/audio
        # ownership while reading procfs. Per-session caching bounds observers.
        async with self._lock:
            runtime = self._sessions.get(session_id)
            if runtime is None or runtime.closing:
                raise HTTPException(status_code=404, detail="Session not found")

        def observe():
            controller = runtime.renderer_controller
            try:
                assignments = controller.render_cpu_assignments if controller is not None else ()
                sample = runtime.engine_stats.sample(running=runtime.worker.is_running, assignments=assignments)
            except (RuntimeError, ValueError):
                sample = dict(available=False, scope="unavailable", cpus=[])
            return EngineStats(session_id=session_id, state=runtime.state,
                sample_voice_overflows=getattr(runtime.worker, "sample_voice_overflow_count", 0),
                renderer=controller.renderer_diagnostics if controller is not None else None, **sample)

        return await asyncio.to_thread(observe)

    @staticmethod
    def _session_info(runtime: RuntimeSession) -> SessionInfo:
        return SessionInfo(
            engine_config=runtime.engine_config,
            session_id=runtime.session_id,
            patch_id=runtime.patch_id,
            instruments=runtime.instruments,
            state=runtime.state,
            audio_graph=runtime.audio_graph,
            mixer=runtime.mixer,
            mixer_revision=runtime.mixer_revision,
            midi_input=runtime.midi_input,
            created_at=runtime.created_at,
            started_at=runtime.started_at,
            renderer=runtime.renderer_controller.renderer_diagnostics if runtime.renderer_controller is not None else None,
        )

    async def _publish(self, session_id: str, event_type: str, payload: dict[str, Any]) -> None:
        event = SessionEvent(session_id=session_id, type=event_type, payload=payload)
        await self._event_bus.publish(event)

    async def _reserve_session_create(self, client_key: str) -> None:
        async with self._lock:
            self._admission.reserve_session_create(
                client_key,
                active_session_count=len(self._sessions),
                now=time.monotonic(),
            )

    async def _release_session_create_reservation(self, client_key: str) -> None:
        async with self._lock:
            self._admission.release_session_create_reservation(client_key)
    def _touch_session_activity_unlocked(self, session_id: str) -> None:
        if session_id not in self._sessions:
            return
        self._session_last_activity[session_id] = time.monotonic()
        self._schedule_session_idle_expiry_unlocked(session_id)

    def _schedule_session_idle_expiry_unlocked(self, session_id: str) -> None:
        self._cancel_session_idle_task_unlocked(session_id)
        self._session_idle_tasks[session_id] = asyncio.create_task(
            self._expire_session_after_idle_timeout(session_id),
            name=f"session-idle-expiry:{session_id}",
        )

    def _cancel_session_idle_task_unlocked(self, session_id: str) -> None:
        task = self._session_idle_tasks.pop(session_id, None)
        if task is not None and task is not asyncio.current_task():
            task.cancel()

    async def _expire_session_after_idle_timeout(self, session_id: str) -> None:
        try:
            await asyncio.sleep(self._settings.session_idle_timeout_seconds)

            async with self._lock:
                runtime = self._sessions.get(session_id)
                if runtime is None:
                    self._session_idle_tasks.pop(session_id, None)
                    return
                if runtime.worker.is_running:
                    self._schedule_session_idle_expiry_unlocked(session_id)
                    return
                if self._connections.has_frontend(session_id) or self._connections.has_browser_controller(session_id):
                    self._schedule_session_idle_expiry_unlocked(session_id)
                    return
                current = self._session_idle_tasks.get(session_id)
                if current is not asyncio.current_task():
                    return
                last_activity = self._session_last_activity.get(session_id, 0.0)
                idle_for = time.monotonic() - last_activity
                if idle_for < self._settings.session_idle_timeout_seconds:
                    self._schedule_session_idle_expiry_unlocked(session_id)
                    return
                self._session_idle_tasks.pop(session_id, None)

            logger.info("Deleting idle session '%s' after timeout.", session_id)
            await self._delete_session_resources(
                session_id,
                detail="Session expired after being idle.",
                close_code=4004,
                close_reason="session_idle_expired",
                event_type="session_idle_expired",
                missing_ok=True,
            )
        except asyncio.CancelledError:
            return
        except Exception:
            logger.exception("Failed during idle cleanup for session '%s'", session_id)

    def _ensure_sequencer(self, runtime: RuntimeSession) -> SessionSequencerRuntime:
        return self._performance_runtime.ensure_sequencer(runtime)

    def _ensure_midi_router(self, runtime: RuntimeSession) -> PerformanceMidiRouter:
        return self._performance_runtime.ensure_midi_router(runtime)

    def _browser_clock_manual_midi_max_future_samples(self, runtime: RuntimeSession) -> int:
        return self._performance_runtime.manual_midi_max_future_samples(runtime)

    def _status_with_arpeggiators(
        self,
        runtime: RuntimeSession,
        status: SessionSequencerStatus,
    ) -> SessionSequencerStatus:
        status = self._performance_runtime.status_with_arpeggiators(runtime, status)
        router = self._ensure_midi_router(runtime)
        status.auditions.update(router.audition_status())
        status.workspace_revisions.update(router.workspace_revisions())
        status.lane_output = runtime.worker.lane_output.status()
        if runtime.singer_playback is not None:
            solo = runtime.singer_playback
            config = runtime.sequencer._config if runtime.sequencer else None
            selected = config.singer_selection if config else ()
            previous = any(reader.previous for reader in solo.bus.readers.values())
            status.singer_playback = dict(state=solo.status, misses=solo.pages.misses, previous=previous,
                                          errors=solo.pages.errors, takes=len(solo.attacks),
                                          completed=solo.completed, total=solo.total,
                                          member_completed=solo.member_completed, member_total=solo.member_total,
                                          selections=[solo.manifest[k] for k, _ in selected if k in solo.manifest])
        status.configuration_generation = runtime.configuration_revision
        return status

    def _resolve_default_midi_input_id(self, midi_inputs: list[MidiInputRef] | None = None) -> str:
        inputs = midi_inputs if midi_inputs is not None else self._midi_service.list_inputs()
        if not inputs:
            return INTERNAL_LOOPBACK_ID
        try:
            return self._midi_service.resolve_input(self._settings.default_midi_device)
        except ValueError:
            return inputs[0].id

    def _resolve_runtime_midi_backend_selector(self, runtime: RuntimeSession) -> str:
        return INTERNAL_LOOPBACK_SELECTOR

    def _target_engine_sample_for_mapped_event(
        self,
        *,
        runtime: RuntimeSession,
        lease: BrowserClockControllerLease | None,
        mapped_backend_monotonic_ns: int | None,
        now_server_ns: int,
    ) -> int:
        return self._browser_clock_runtime.target_engine_sample_for_mapped_event(
            runtime=runtime,
            lease=lease,
            mapped_backend_monotonic_ns=mapped_backend_monotonic_ns,
            now_server_ns=now_server_ns,
        )

    def _browser_clock_render_telemetry(
        self,
        *,
        lease: BrowserClockControllerLease | None,
        request: BrowserClockRequestRenderRequest,
        server_received_ns: int,
        server_render_start_ns: int,
        server_render_end_ns: int,
    ) -> dict[str, object]:
        return self._browser_clock_runtime.render_telemetry(
            lease=lease,
            request=request,
            server_received_ns=server_received_ns,
            server_render_start_ns=server_render_start_ns,
            server_render_end_ns=server_render_end_ns,
        )

    async def _require_host_midi_bridge(self, connection_id: str) -> HostMidiBridgeLease:
        async with self._lock:
            return self._host_midi_bridges.require(connection_id)

    @staticmethod
    def _session_midi_request_from_bytes(message: list[int]) -> SessionMidiEventRequest | None:
        return session_midi_request_from_bytes(message)

    def _remember_running_loop(self) -> None:
        try:
            self._loop = asyncio.get_running_loop()
        except RuntimeError:
            return

    @staticmethod
    def _browser_clock_sequencer_status_message(
        *,
        request_id: str,
        action: str,
        status: SessionSequencerStatus,
    ) -> dict[str, object]:
        return {
            "type": "sequencer_status",
            "request_id": request_id,
            "action": action,
            "sequencer_status": status.model_dump(mode="json"),
        }

    @staticmethod
    def _assert_browser_clock_mode(runtime: RuntimeSession) -> None:
        if runtime.worker.audio_output_mode != "browser_clock":
            raise HTTPException(
                status_code=409,
                detail="Browser-clock control requires VISUALCSOUND_AUDIO_OUTPUT_MODE=browser_clock.",
            )

    async def _disconnect_browser_clock_controller(
        self,
        session_id: str,
        *,
        detail: str,
        close_code: int,
        close_reason: str,
    ) -> None:
        lease: BrowserClockControllerLease | None = None
        async with self._lock:
            lease = self._connections.remove_browser_controller(session_id)
            self._cancel_browser_clock_auto_stop_task_unlocked(session_id)
        if lease is None:
            return
        try:
            await lease.send_json({"type": "engine_error", "detail": detail})
        except Exception:
            logger.exception("Failed to notify browser-clock controller for session '%s'", session_id)
        try:
            await lease.close(close_code, close_reason)
        except Exception:
            logger.exception("Failed to close browser-clock controller for session '%s'", session_id)

    async def _drop_frontend_connection(
        self,
        session_id: str,
        connection_id: str,
        *,
        immediate_stop: bool,
        reason: str,
    ) -> None:
        should_stop_now = False

        async with self._lock:
            self._cancel_frontend_heartbeat_watchdog_unlocked(session_id, connection_id)

            if not self._connections.remove_frontend(session_id, connection_id):
                return

            if session_id not in self._sessions:
                return

            if self._connections.has_frontend(session_id):
                return

            if immediate_stop:
                self._cancel_frontend_auto_stop_task_unlocked(session_id)
                should_stop_now = True
            else:
                self._schedule_frontend_auto_stop_task_unlocked(
                    session_id=session_id,
                    delay_seconds=self._settings.frontend_disconnect_grace_seconds,
                    reason=reason,
                )

        if should_stop_now:
            await self._auto_stop_session_if_running(session_id, reason)

    def _reset_frontend_heartbeat_watchdog_unlocked(self, session_id: str, connection_id: str) -> None:
        watchdogs = self._frontend_heartbeat_watchdogs.setdefault(session_id, {})
        existing = watchdogs.pop(connection_id, None)
        if existing is not None:
            existing.cancel()
        watchdogs[connection_id] = asyncio.create_task(
            self._frontend_heartbeat_watchdog(session_id, connection_id),
            name=f"frontend-heartbeat:{session_id}:{connection_id}",
        )

    def _cancel_frontend_heartbeat_watchdog_unlocked(self, session_id: str, connection_id: str) -> None:
        watchdogs = self._frontend_heartbeat_watchdogs.get(session_id)
        if not watchdogs:
            return
        task = watchdogs.pop(connection_id, None)
        current_task = asyncio.current_task()
        if task is not None and task is not current_task:
            task.cancel()
        if not watchdogs:
            self._frontend_heartbeat_watchdogs.pop(session_id, None)

    async def _frontend_heartbeat_watchdog(self, session_id: str, connection_id: str) -> None:
        try:
            await asyncio.sleep(self._settings.frontend_heartbeat_timeout_seconds)
        except asyncio.CancelledError:
            return

        logger.info(
            "Frontend heartbeat timed out for session '%s' connection '%s'",
            session_id,
            connection_id,
        )
        await self._drop_frontend_connection(
            session_id,
            connection_id,
            immediate_stop=True,
            reason="heartbeat_timeout",
        )

    def _schedule_frontend_auto_stop_task_unlocked(
        self,
        *,
        session_id: str,
        delay_seconds: float,
        reason: str,
    ) -> None:
        self._cancel_frontend_auto_stop_task_unlocked(session_id)
        self._frontend_auto_stop_tasks[session_id] = asyncio.create_task(
            self._frontend_auto_stop_after_delay(session_id, delay_seconds, reason),
            name=f"frontend-autostop:{session_id}",
        )

    def _cancel_frontend_auto_stop_task_unlocked(self, session_id: str) -> None:
        task = self._frontend_auto_stop_tasks.pop(session_id, None)
        if task is not None:
            task.cancel()

    async def _frontend_auto_stop_after_delay(self, session_id: str, delay_seconds: float, reason: str) -> None:
        try:
            await asyncio.sleep(delay_seconds)

            async with self._lock:
                if self._connections.has_frontend(session_id):
                    return
                current = self._frontend_auto_stop_tasks.get(session_id)
                if current is not asyncio.current_task():
                    return
                self._frontend_auto_stop_tasks.pop(session_id, None)

            await self._auto_stop_session_if_running(session_id, reason)
        except asyncio.CancelledError:
            return
        except Exception:
            logger.exception("Failed during frontend disconnect auto-stop for session '%s'", session_id)

    def _schedule_browser_clock_auto_stop_task_unlocked(self, *, session_id: str, delay_seconds: float) -> None:
        self._cancel_browser_clock_auto_stop_task_unlocked(session_id)
        self._browser_clock_auto_stop_tasks[session_id] = asyncio.create_task(
            self._browser_clock_auto_stop_after_delay(session_id, delay_seconds),
            name=f"browser-clock-autostop:{session_id}",
        )

    def _cancel_browser_clock_auto_stop_task_unlocked(self, session_id: str) -> None:
        task = self._browser_clock_auto_stop_tasks.pop(session_id, None)
        if task is not None:
            task.cancel()

    async def _browser_clock_auto_stop_after_delay(self, session_id: str, delay_seconds: float) -> None:
        try:
            await asyncio.sleep(delay_seconds)

            async with self._lock:
                if self._connections.has_browser_controller(session_id):
                    return
                current = self._browser_clock_auto_stop_tasks.get(session_id)
                if current is not asyncio.current_task():
                    return
                self._browser_clock_auto_stop_tasks.pop(session_id, None)

            await self._auto_stop_session_if_running(session_id, "browser_clock_controller_disconnect")
        except asyncio.CancelledError:
            return
        except Exception:
            logger.exception("Failed during browser-clock controller auto-stop for session '%s'", session_id)

    async def _auto_stop_session_if_running(self, session_id: str, reason: str) -> None:
        try:
            runtime = await self._get_session(session_id)
        except HTTPException as exc:
            if exc.status_code == 404:
                return
            raise

        if not runtime.worker.is_running:
            return

        try:
            await self.stop_session(session_id, only_if_disconnected=reason)
        except HTTPException as exc:
            if exc.status_code != 404:
                logger.warning(
                    "Auto-stop for session '%s' failed with HTTP %s: %s",
                    session_id,
                    exc.status_code,
                    exc.detail,
                )
        except Exception:
            logger.exception("Auto-stop for session '%s' failed", session_id)

    def _publish_from_thread(
        self,
        session_id: str,
        event_type: str,
        payload: dict[str, Any],
    ) -> None:
        loop = self._loop
        if loop is None:
            return
        coroutine = self._publish(session_id=session_id, event_type=event_type, payload=payload)
        if loop.is_closed():
            coroutine.close()
            return

        try:
            future = asyncio.run_coroutine_threadsafe(
                coroutine,
                loop,
            )
            future.add_done_callback(self._handle_threadsafe_publish_result)
        except Exception:  # pragma: no cover - thread to loop failures are environment-dependent
            coroutine.close()
            logger.exception("Failed to publish sequencer event from worker thread")

    @staticmethod
    def _handle_threadsafe_publish_result(future: object) -> None:
        try:
            error = getattr(future, "exception")()
        except Exception:  # pragma: no cover - event-loop dependent
            logger.exception("Failed to inspect sequencer publish future state")
            return
        if error is not None:  # pragma: no cover - event-loop dependent
            logger.warning("Sequencer event publish failed: %s", error)
