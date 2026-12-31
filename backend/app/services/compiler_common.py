from __future__ import annotations

from dataclasses import dataclass, field
from enum import StrEnum

from backend.app.models.sample_player import SamplePlayback
from backend.app.models.dx7 import Dx7Banks
from backend.app.models.patch import Connection, NodeInstance, PatchDocument
from backend.app.models.opcode import OpcodeSpec
from backend.app.models.audio import AudioDiagnostic

# Native MIDI readers that also have a note/velocity p-field representation.
MIDI_NOTE_READERS = frozenset({"cpsmidi", "cpsmidib", "cpsmidib_i", "cpstmid", "ampmidi", "midi_note", "notnum"})
OPTIONAL_OMIT_MARKER = "__VS_OPTIONAL_OMIT__"
INPUT_FORMULAS_LAYOUT_KEY = "input_formulas"
GEN_NODES_LAYOUT_KEY = "gen_nodes"
SFLOAD_NODES_LAYOUT_KEY = "sfload_nodes"
FORMULA_TARGET_KEY_SEPARATOR = "::"
DEFAULT_CSOUND_SOFTWARE_BUFFER_SAMPLES = 128
DEFAULT_CSOUND_HARDWARE_BUFFER_SAMPLES = 512


class CompilationProfile(StrEnum):
    """Execution context, independent of MIDI versus score note delivery."""

    LIVE = "live"
    OFFLINE = "offline"


class CompilationError(Exception):
    def __init__(self, diagnostics: list[str], *, audio_diagnostics: list[AudioDiagnostic] | None = None):
        self.diagnostics = diagnostics
        self.audio_diagnostics = audio_diagnostics or []
        super().__init__("Patch compilation failed")

    def detail(self) -> dict:
        detail = {"diagnostics": self.diagnostics}
        if self.audio_diagnostics:
            detail["audioDiagnostics"] = [d.model_dump(by_alias=True, exclude_none=True) for d in self.audio_diagnostics]
        return detail


@dataclass(slots=True)
class CompiledNode:
    node: NodeInstance
    spec: OpcodeSpec


@dataclass(slots=True)
class PatchInstrumentTarget:
    patch: PatchDocument
    midi_channel: int
    assignment_id: str | None = None
    always_on: bool = False
    performance_controller_values: dict[str, float] = field(default_factory=dict)
    performance_controller_midi_ccs: dict[str, int] = field(default_factory=dict)
    effect_controller_channel: int = field(default=16, kw_only=True)
    offline_live_controllers: set[str] = field(default_factory=set, kw_only=True)
    score_branch_comments: tuple[str, ...] = field(default=(), kw_only=True)
    effect_source_ids: tuple[str, ...] = field(default_factory=tuple)
    effect_routes: tuple[tuple[str, str], ...] = field(default_factory=tuple)
    samples: dict[int, SamplePlayback] = field(default_factory=dict)
    sample_filecodes: dict[str, int] = field(default_factory=dict)
    fm6_preview: dict[str, dict[str, float]] = field(default_factory=dict)
    dx7_banks: Dx7Banks = field(default_factory=dict)
    dx7_rack_preview: bool = False

    @property
    def controller_channel(self) -> int:
        return self.effect_controller_channel if self.always_on else self.midi_channel

    def instance_id(self, index: int) -> str:
        """Legacy assignments use their one-based position in the compiled bundle."""
        return self.assignment_id or f"instrument-{index}"


@dataclass(slots=True)
class SfloadGlobalRequest:
    node_id: str
    var_name: str
    filename: str


@dataclass(slots=True)
class CompiledInstrumentLines:
    instrument_lines: list[str]
    sfload_global_requests: list[SfloadGlobalRequest]
    global_header_lines: list[str]
    diagnostics: list[str] = field(default_factory=list)


@dataclass(slots=True)
class CompiledGraphContext:
    compiled_nodes: dict[str, CompiledNode]
    inbound_index: dict[tuple[str, str], list[Connection]]
    ordered_ids: list[str]
    root_order: list[str] = field(default_factory=list)
    case_orders: dict[tuple[str, str], list[str]] = field(default_factory=dict)
