from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any
import threading
import asyncio

from backend.app.engine.realtime_renderer import RealtimeRenderer
from backend.app.engine.renderer_factory import create_realtime_renderer
from backend.app.engine.live_midi_activity import LiveMidiActivity
from backend.app.engine.engine_stats import EngineStatsSampler
from backend.app.models.patch import EngineConfig
from backend.app.models.audio import AudioGraph, MixerState
from backend.app.models.sample_player import SampleAssets
from backend.app.models.session import CompileArtifact, SessionInstrumentAssignment, SessionState


@dataclass(slots=True)
class RuntimeSession:
    session_id: str
    instruments: list[SessionInstrumentAssignment]
    engine_config: EngineConfig = field(default_factory=EngineConfig)
    sample_assets: SampleAssets = field(default_factory=dict)
    sample_previews: dict[str, str] = field(default_factory=dict)
    state: SessionState = SessionState.IDLE
    midi_input: str | None = None
    created_at: datetime = field(default_factory=lambda: datetime.now(timezone.utc))
    started_at: datetime | None = None
    compile_artifact: CompileArtifact | None = None
    audio_graph: AudioGraph | None = None
    mixer: MixerState = field(default_factory=MixerState)
    mixer_revision: int = 0
    cloud_tempo: int | None = None
    preview_patches: dict = field(default_factory=dict)
    worker: RealtimeRenderer = field(default_factory=create_realtime_renderer)
    renderer_controller: Any = None
    singer_playback: Any = None
    engine_stats: EngineStatsSampler = field(default_factory=EngineStatsSampler)
    midi_router: Any = None
    sequencer: Any = None
    sequencer_request: Any = None
    # Request counters cancel work in flight. Only committed music advances the public revision.
    configuration_revision: int = 0
    configuration_generation: int = 0
    arpeggiator_generation: int = 0
    device_transport_epoch: int = 0
    device_transport_generations: dict[str, int] = field(default_factory=dict)
    configuration_lock: Any = field(default_factory=threading.Lock)
    lifecycle_lock: asyncio.Lock = field(default_factory=asyncio.Lock)
    closing: bool = False
    cleanup_task: asyncio.Task[None] | None = None
    stopping: bool = False
    stop_requests: int = 0
    lifecycle_generation: int = 0
    failure_pending: bool = False
    host_midi_lock: asyncio.Lock = field(default_factory=asyncio.Lock)
    live_midi_activity: LiveMidiActivity = field(default_factory=LiveMidiActivity)

    @property
    def patch_id(self) -> str:
        return self.instruments[0].patch_id if self.instruments else ""
