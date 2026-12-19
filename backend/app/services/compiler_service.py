from __future__ import annotations

import sys
from pathlib import PurePosixPath

from backend.app.services import compiler_singer as singer
from backend.app.models.patch import EngineConfig, PatchDocument
from backend.app.models.audio import AudioGraph
from backend.app.models.render_plan import RenderDependencyGraph
from backend.app.models.session import CompileArtifact
from backend.app.services.compiler_common import (
    CompiledInstrumentLines,
    CompilationError,
    CompilationProfile,
    PatchInstrumentTarget,
    SfloadGlobalRequest,
)
from backend.app.services.audio_routing_service import resolve_audio_routes
from backend.app.services.compiler_graph import compile_graph_context, resolve_shared_engine, validate_target_channels
from backend.app.services.compiler_orchestra import OrchestraEmitter, wrap_csd
from backend.app.services.gen_asset_service import GenAssetService
from backend.app.services.opcode_service import OpcodeService
from backend.app.services.performance_controller_service import controller_manifest_for_targets, controller_setter_lines
from backend.app.services.orc_metadata import format_csd_comment_value, instrument_metadata_comments
from backend.app.services.compiler_legato import LEGATO_OPCODES, collector_lines, has_legato, panic_listener_lines, validate_legato
from backend.app.services.compiler_waveguide import waveguide_header
from backend.app.services.compiler_sample_player import has_sample_player, setup_sample_tables, validate_sample_target
from backend.app.services.compiler_granular import granular_header
from backend.app.services.compiler_swept_gate import swept_gate_header
from backend.app.services.compiler_dx7 import dx7_header
from backend.app.services.compiler_fm6 import fm6_header, validate_fm6_target


class CompilerService:
    def __init__(
        self,
        opcode_service: OpcodeService,
        gen_asset_service: GenAssetService | None = None,
    ) -> None:
        self._opcode_service = opcode_service
        self.gen_asset_service = gen_asset_service
        self._orchestra_emitter = OrchestraEmitter(gen_asset_service=gen_asset_service)

    def analyze_realtime_graph(
        self, targets: list[PatchInstrumentTarget], audio_graph: AudioGraph | None = None, *, engine_config: EngineConfig | None = None,
    ) -> RenderDependencyGraph:
        """Optional LIVE/MIDI analysis; never selects rendering or replaces compile validation."""
        from backend.app.services.compiler_render_graph import analyze_render_graph
        return analyze_render_graph(targets, audio_graph, self._opcode_service, engine_config=engine_config,
                                    gen_asset_service=self.gen_asset_service)

    def compile_realtime_partitions(self, targets, audio_graph, mixer, plan, *, engine_config=None, verify_voices=False):
        """Compile internal live partitions, optionally certifying voice banks for qualification."""
        from backend.app.services.compiler_partitioned import compile_realtime_partitions
        return compile_realtime_partitions(self, targets, audio_graph, mixer, plan, engine_config=engine_config,
                                          verify_voices=verify_voices)

    def compile_patch(
        self,
        patch: PatchDocument,
        midi_input: str,
        rtmidi_module: str,
    ) -> CompileArtifact:
        return self.compile_patch_bundle(
            targets=[
                PatchInstrumentTarget(
                    patch=patch,
                    midi_channel=0,
                    always_on=patch.always_on,
                )
            ],
            midi_input=midi_input,
            rtmidi_module=rtmidi_module,
        )

    def compile_patch_bundle(
        self,
        targets: list[PatchInstrumentTarget],
        midi_input: str,
        rtmidi_module: str,
        *,
        engine_config: EngineConfig | None = None,
        packaged_asset_paths: frozenset[str] = frozenset(),
        hrtf_directory: PurePosixPath | None = None,
        performance_input_mode: str = "midi",
        profile: CompilationProfile = CompilationProfile.LIVE,
        singer_files: bool = False,
        external_controller_setter: bool = False,
        offline_mixer=None,
        audio_graph=None,
        mixer=None,
    ) -> CompileArtifact:
        if not targets:
            raise CompilationError(["At least one patch must be provided for compilation."])
        bypassed = ({identity for identity, strip in mixer.strips.items() if strip.bypass}
                    if profile == CompilationProfile.OFFLINE and audio_graph is not None and mixer else set())
        for target in targets:
            validate_sample_target(target)
            if singer.has_singer(target.patch):
                if target.always_on or target.patch.always_on:
                    raise CompilationError(["Singer requires a non-Continuous instrument."])
                if (profile == CompilationProfile.OFFLINE or performance_input_mode == "score") and not singer_files:
                    raise CompilationError(["Singer CSD requires a prepared phrase timeline."])
            validate_fm6_target(target)
            if target.assignment_id in bypassed:
                continue
            validate_legato(target.patch)
            if has_legato(target.patch) and target.always_on:
                raise CompilationError(["midi_legato cannot be assigned as a continuous instrument."])

        controller_manifest = controller_manifest_for_targets(targets, self._opcode_service, omitted=bypassed)
        controller_manifest = {key: value for key, value in controller_manifest.items() if value}

        if audio_graph is not None:
            from backend.app.models.audio import MixerState
            from backend.app.services.compiler_mixer import compile_mixer_bundle
            artifact = compile_mixer_bundle(self, targets, audio_graph, mixer or MixerState(),
                midi_input=midi_input, rtmidi_module=rtmidi_module,
                packaged_asset_paths=packaged_asset_paths, hrtf_directory=hrtf_directory,
                performance_input_mode=performance_input_mode, profile=profile, engine_config=engine_config,
                external_controller_setter=external_controller_setter, offline_mixer=offline_mixer,
                controller_manifest=controller_manifest)
            if controller_manifest:
                artifact.manifest["performanceControllers"] = controller_manifest
            return artifact

        validate_target_channels(targets, phrase_files=profile == CompilationProfile.OFFLINE)
        engine = engine_config or resolve_shared_engine(targets)

        instrument_names = self._instrument_names(targets)
        legato_targets = {index: target for index, target in enumerate(targets, 1) if has_legato(target.patch)}
        setter_count = int(profile == CompilationProfile.OFFLINE and any(t.performance_controller_midi_ccs for t in targets))
        listener_count = int(bool(legato_targets) and performance_input_mode != "score")
        collector_refs = {index: str(number) for number, index in enumerate(legato_targets, 1 + listener_count + setter_count)}
        offset = len(legato_targets) + listener_count + setter_count
        note_refs = {target.instance_id(index): collector_refs.get(index, str(index + offset))
                     for index, target in enumerate(targets, 1)}

        sample_setup, sample_bindings = setup_sample_tables(
            targets, [str(index + offset) for index in range(1, len(targets) + 1)],
            stored_filecode=self.sample_filecode, live=profile == CompilationProfile.LIVE,
        )
        orc_lines = [
            f"sr = {engine.sr}",
            f"ksmps = {engine.ksmps}",
            f"nchnls = {engine.nchnls}",
            f"0dbfs = {engine.zero_dbfs}",
            "",
        ]
        orc_lines.extend(sample_setup)
        if setter_count and not external_controller_setter:
            orc_lines.extend(controller_setter_lines(controller_manifest))
        orc_lines.extend(waveguide_header(targets))
        orc_lines.extend(granular_header(targets))
        orc_lines.extend(swept_gate_header(targets))
        orc_lines.extend(fm6_header(targets))
        orc_lines.extend(dx7_header(targets, preallocate=profile == CompilationProfile.LIVE))
        if legato_targets:
            orc_lines.extend([LEGATO_OPCODES, ""])
            for index, target in legato_targets.items():
                orc_lines.extend(collector_lines(f"{index}_{target.patch.id}", int(collector_refs[index]), performance_input_mode))
            if listener_count:
                orc_lines.extend(panic_listener_lines([(f"{index}_{target.patch.id}", target.midi_channel)
                                                      for index, target in legato_targets.items()], instrument_number=1 + setter_count))
        if performance_input_mode == "score":
            orc_lines.extend([*self._orchestra_emitter.score_controller_header_lines(), ""])
        elif legato_targets or setter_count or any(singer.has_singer(target.patch) or has_sample_player(target.patch) for target in targets):
            orc_lines.append("massign 0, 0")
            for index, target in enumerate(targets, 1):
                if not target.always_on and not singer.has_singer(target.patch) and not has_sample_player(target.patch) and (target.midi_channel > 0 or len(targets) == 1):
                    orc_lines.append(f"massign {target.midi_channel}, {note_refs[target.instance_id(index)]}")
        else:
            orc_lines.extend(
                [
                    *self._orchestra_emitter.massign_lines(targets, instrument_names=instrument_names),
                    "",
                ]
            )

        compiled_instruments: list[tuple[int, PatchInstrumentTarget, CompiledInstrumentLines]] = []
        global_header_lines: list[str] = []
        sfload_global_requests: list[SfloadGlobalRequest] = []
        diagnostics: list[str] = []

        for instrument_number, target in enumerate(targets, start=1):
            graph_context = compile_graph_context(target.patch.graph, self._opcode_service)
            compiled_lines = self._orchestra_emitter.compile_instrument_lines(
                target.patch,
                graph_context=graph_context,
                instrument_number=instrument_number + offset,
                instrument_name=instrument_names[instrument_number - 1] if instrument_names is not None else None,
                global_scope_key=f"{instrument_number}_{target.patch.id}",
                instance_id=target.instance_id(instrument_number),
                sample_rate=engine.sr, hrtf_directory=hrtf_directory,
                packaged_asset_paths=packaged_asset_paths,
                performance_input_mode=performance_input_mode,
                score_midi_channel=target.midi_channel,
                performance_controllers=controller_manifest.get(target.instance_id(instrument_number), {}),
                live_controllers=profile == CompilationProfile.LIVE,
                offline_live_controllers=target.offline_live_controllers,
                dx7_banks=target.dx7_banks,
                dx7_rack_preview=target.dx7_rack_preview,
                preallocate_dx7=profile == CompilationProfile.LIVE,
                sampler_mapped=bool(target.samples),
                fm6_preview=target.fm6_preview,
                legato_identity=f"{instrument_number}_{target.patch.id}" if instrument_number in legato_targets else None,
            )
            compiled_instruments.append((instrument_number, target, compiled_lines))
            global_header_lines.extend(compiled_lines.global_header_lines)
            sfload_global_requests.extend(compiled_lines.sfload_global_requests)
            diagnostics.extend(compiled_lines.diagnostics)

        if global_header_lines:
            orc_lines.extend([*global_header_lines, ""])

        global_sfload_lines = self._orchestra_emitter.render_sfload_global_requests(sfload_global_requests)
        if global_sfload_lines:
            orc_lines.extend([*global_sfload_lines, ""])

        route_lines = self._audio_route_lines(targets, instrument_names)
        if route_lines:
            orc_lines.extend(["; effect audio routing", *route_lines, ""])

        always_on_lines = self._always_on_lines(targets, instrument_names)
        if always_on_lines:
            orc_lines.extend(["; always-on instruments", *always_on_lines, ""])

        for instrument_number, target, compiled_lines in compiled_instruments:
            instrument_ref = (
                instrument_names[instrument_number - 1] if instrument_names is not None else str(instrument_number + offset)
            )
            orc_lines.extend(
                [
                    *instrument_metadata_comments(target, instrument_ref),
                    f"instr {instrument_ref}",
                    *[f"  {line}" if line else "" for line in compiled_lines.instrument_lines],
                    "endin",
                    "",
                ]
            )

        orc = "\n".join(orc_lines).rstrip()
        csd = self._wrap_csd(
            orc,
            midi_input,
            rtmidi_module,
            software_buffer=engine.software_buffer,
            hardware_buffer=engine.hardware_buffer,
        )
        manifest = {"performanceControllers": controller_manifest} if controller_manifest else {}
        if sample_bindings:
            manifest["sampleBindings"] = sample_bindings
        if legato_targets or setter_count:
            manifest["instrumentReferences"] = {target.instance_id(index): str(index + offset)
                                                for index, target in enumerate(targets, 1)}
            manifest["noteInstrumentReferences"] = note_refs
            manifest["legatoInstanceIds"] = [targets[index - 1].instance_id(index) for index in legato_targets]
        return CompileArtifact(orc=orc, csd=csd, diagnostics=diagnostics, manifest=manifest)

    def sample_filecode(self, stored_name: str) -> int:
        if self.gen_asset_service is None:
            raise ValueError("No managed audio storage is available.")
        return self.gen_asset_service.ensure_gen01_numeric_filecode_alias(stored_name)

    @staticmethod
    def _instrument_names(targets: list[PatchInstrumentTarget]) -> list[str] | None:
        if not any(target.always_on or target.effect_source_ids or target.effect_routes or has_legato(target.patch) for target in targets):
            return None
        return [f"vcs_instr_{index}" for index, _target in enumerate(targets, start=1)]

    def _audio_route_lines(
        self,
        targets: list[PatchInstrumentTarget],
        instrument_names: list[str] | None,
    ) -> list[str]:
        if instrument_names is None:
            return []

        instrument_name_by_assignment_id: dict[str, str] = {}
        for target, instrument_name in zip(targets, instrument_names, strict=True):
            if target.assignment_id:
                instrument_name_by_assignment_id[target.assignment_id] = instrument_name

        lines: list[str] = []
        target_by_id = {target.assignment_id: target for target in targets}
        for route in resolve_audio_routes(targets):
            source_name = instrument_name_by_assignment_id[route.source_assignment_id]
            target_name = instrument_name_by_assignment_id[route.target_assignment_id]
            source_label = target_by_id[route.source_assignment_id].patch.name
            target_label = target_by_id[route.target_assignment_id].patch.name
            lines.append(
                "; audio route: " + format_csd_comment_value(
                    f"{source_label} [{route.source_assignment_id}] output {route.source_port_name}"
                ) + " -> " + format_csd_comment_value(
                    f"{target_label} [{route.target_assignment_id}] input {route.target_port_name}"
                )
            )
            lines.append(
                "connect "
                f"{OrchestraEmitter._format_csound_string(source_name)}, "
                f"{OrchestraEmitter._format_csound_string(route.source_port_name)}, "
                f"{OrchestraEmitter._format_csound_string(target_name)}, "
                f"{OrchestraEmitter._format_csound_string(route.target_port_name)}"
            )
        return lines

    @staticmethod
    def _always_on_lines(
        targets: list[PatchInstrumentTarget],
        instrument_names: list[str] | None,
    ) -> list[str]:
        if instrument_names is None:
            return []
        return [
            f"alwayson {OrchestraEmitter._format_csound_string(instrument_name)}"
            for target, instrument_name in zip(targets, instrument_names, strict=True)
            if target.always_on or has_legato(target.patch)
        ]

    @staticmethod
    def _wrap_csd(
        orc: str,
        midi_input: str,
        rtmidi_module: str,
        software_buffer: int = 128,
        hardware_buffer: int = 512,
    ) -> str:
        return wrap_csd(
            orc,
            midi_input,
            rtmidi_module,
            software_buffer=software_buffer,
            hardware_buffer=hardware_buffer,
            runtime_platform=sys.platform,
        )
