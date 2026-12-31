from __future__ import annotations

from bisect import bisect_left, bisect_right
from collections import Counter, defaultdict
from dataclasses import dataclass, replace
from io import BytesIO
from tempfile import TemporaryDirectory
from backend.app.services.singer_export import SingerTimeline
from backend.app.services.compiler_singer import has_singer
from pathlib import Path, PurePosixPath
from typing import BinaryIO
import re
from time import perf_counter as _monotonic_seconds
import zipfile

from backend.app.engine.lane_output import LaneOutputGate
from backend.app.models.export import (
    ExportedPatchDefinition,
    OFFLINE_CSD_EXPORT_MAX_MIDI_EVENTS,
    OFFLINE_CSD_EXPORT_MAX_WALL_SECONDS,
    PerformanceCsdExportRequest,
    PerformanceExportPayload,
)
from backend.app.models.patch import EngineConfig, PatchDocument, PatchGraph
from backend.app.models.sequencer_constants import TRANSPORT_STEPS_PER_BEAT
from backend.app.models.session import SessionSequencerTimingConfig
from backend.app.services.compiler_service import CompilerService, PatchInstrumentTarget
from backend.app.services.compiler_common import CompilationProfile
from backend.app.services.compiler_orchestra import OrchestraEmitter, SCORE_CONTROLLER_ARRAY_NAME
from backend.app.services.gen_asset_service import GenAssetService
from backend.app.services.hrtf import hrtf_files
from backend.app.services.adsyn_analysis import validate_adsyn_analysis
from backend.app.services.arpeggiator_runtime import PerformanceMidiRouter
from backend.app.services.sequencer_runtime import SessionSequencerRuntime
from backend.app.services.performance_export_selection import resolve_export_lane_channels, select_performance_csd_instruments
from backend.app.services.performance_controller_service import controller_definitions, controller_midi_value
from backend.app.services.master_migration import normalize_master_bundle
from backend.app.services.performance_export_compaction import compact_score_macros, controller_note_filters
from backend.app.services.performance_export_branches import remove_unused_branches
from backend.app.services.performance_export_patterns import sequence_score_patterns
from backend.app.services.offline_performance_controls import (
    OfflineControlRoutes, OfflineMidiExportBudgetExceededError, OfflineMidiExportTimeoutError, capture_controls,
)
from backend.app.services.performance_export_splines import SplineCapture, SplineExport, SPLINE_INSTRUMENT
from backend.app.services.performance_export_curves import (
    DEFAULT_CURVE_TOLERANCE, approximate_controller_events, curve_controller_indices, curve_orchestra_lines,
    is_curve_score_line,
)

OFFLINE_RENDER_SR = 48_000
MIDI_TICKS_PER_QUARTER = 480
OFFLINE_RENDER_KSMPS = 1
OFFLINE_RENDER_RELEASE_TAIL_SECONDS = 2.0


@dataclass(slots=True)
class BundledAsset:
    source_path: Path
    archive_path: str


@dataclass(slots=True)
class CapturedMidiEvent:
    time_seconds: float
    message: bytes
    sequence: int
    source: str = ""
    sample_source: str | None = None


@dataclass(slots=True)
class ScoreNoteEvent:
    instrument_ref: str
    start_seconds: float
    duration_seconds: float
    midi_channel: int
    note: int
    velocity: int
    sequence: int = 0


@dataclass(slots=True)
class ScoreControllerEvent:
    time_seconds: float
    midi_channel: int
    controller_number: int
    value: int
    sequence: int


class OfflineMidiExportNoNoteEventsError(ValueError):
    pass


class _MidiCaptureService:
    def __init__(self, *, max_events: int, sample_cancels=None, rate=OFFLINE_RENDER_SR) -> None:
        self.rate = rate
        self._max_events = max(1, int(max_events))
        self.events: list[CapturedMidiEvent] = []
        self.current_time_seconds = 0.0
        self.current_sample = 0
        self.event_budget_exceeded = False
        self._sequence = 0
        self.sample_cancels = sample_cancels

    def _append_event(self, *, time_seconds: float, message: list[int], source: str = "", sample_source: str | None = None) -> None:
        if len(self.events) >= self._max_events:
            self.event_budget_exceeded = True
            return
        sequence = self._sequence
        self._sequence += 1
        self.events.append(
            CapturedMidiEvent(
                time_seconds=max(0.0, float(time_seconds)),
                message=bytes(int(value) & 0xFF for value in message),
                sequence=sequence,
                source=source,
                sample_source=sample_source,
            )
        )

    def raise_if_event_budget_exceeded(self) -> None:
        if self.event_budget_exceeded or len(self.events) > self._max_events:
            raise OfflineMidiExportBudgetExceededError(
                "Offline performance CSD export generated too many MIDI events "
                f"(limit {self._max_events})."
            )

    def send_scheduled_message(
        self,
        _midi_input_selector: str,
        message: list[int],
        *,
        delivery_delay_seconds: float | None = None,
    ) -> str:
        self._append_event(
            time_seconds=0.0 if delivery_delay_seconds is None else delivery_delay_seconds,
            message=message,
        )
        return "offline-export"

    def enqueue_timestamped_midi(
        self,
        message: list[int],
        *,
        source: str,
        target_engine_sample: int | None = None,
        delivery_delay_seconds: float | None = None,
        source_timestamp_ns: int | None = None,
        mapped_backend_monotonic_ns: int | None = None,
        sync_stale: bool = False,
        sample_source: str | None = None,
    ) -> bool:
        _ = (source_timestamp_ns, mapped_backend_monotonic_ns, sync_stale)
        if target_engine_sample is not None:
            event_time = max(0.0, int(target_engine_sample) / float(self.rate))
        else:
            event_time = self.current_time_seconds + max(0.0, float(delivery_delay_seconds or 0.0))
        self._append_event(time_seconds=event_time, message=message, source=source, sample_source=sample_source)
        return not self.event_budget_exceeded

    def cancel_sample_sources(self, sources, sample=None):
        if self.sample_cancels is not None:
            if len(self.sample_cancels) + len(self.events) >= self._max_events:
                self.event_budget_exceeded = True
                return
            self.sample_cancels.append((self.current_sample if sample is None else sample, self._sequence, frozenset(sources)))
            self._sequence += 1

    def send_scheduled_messages(
        self,
        _midi_input_selector: str,
        messages: list[list[int]],
        *,
        delivery_delay_seconds: float | None = None,
    ) -> str:
        for message in messages:
            self.send_scheduled_message(
                _midi_input_selector,
                message,
                delivery_delay_seconds=delivery_delay_seconds,
            )
        return "offline-export"


@dataclass
class PreparedAudio:
    csd: str
    events: list[CapturedMidiEvent]
    duration: float
    assets: list[BundledAsset]
    sources: dict[str, str]
    warnings: list[str]
    zero_dbfs: float
    spool: TemporaryDirectory | None = None


class PerformanceExportService:
    def __init__(
        self,
        compiler_service: CompilerService,
        gen_asset_service: GenAssetService,
        *, singer_assets=None, infer=False, quota=2**31, workdir=None,
    ) -> None:
        self._singer_assets = singer_assets
        self._infer = infer
        self._quota = quota
        self._workdir = workdir
        self._compiler_service = compiler_service
        self._gen_asset_service = gen_asset_service

    def build_performance_csd_archive(self, request: PerformanceCsdExportRequest, *, output: BinaryIO | None = None) -> bytes | None:
        with TemporaryDirectory(dir=self._workdir) as folder:
            return self._prepare(request, output=output, folder=folder)

    def prepare_audio(self, request: PerformanceCsdExportRequest, rate: int) -> PreparedAudio:
        if rate not in (44100, 48000):
            raise ValueError("Unsupported audio sample rate")
        spool = TemporaryDirectory(dir=self._workdir)
        try:
            prepared = self._prepare(request.model_copy(update={"event_source": "midiFile", "samples_in_subfolder": True}),
                                     audio_rate=rate, folder=spool.name)
            prepared.spool = spool
            return prepared
        except BaseException:
            spool.cleanup()
            raise

    def _prepare(self, request, *, folder, output=None, audio_rate=None):
        rate = audio_rate or OFFLINE_RENDER_SR
        exported = request.performance_export
        if exported.performance.config.audio_graph is not None:
            normalized = normalize_master_bundle(exported.model_dump(mode="json", by_alias=True))
            request = request.model_copy(update={"performance_export": type(exported).model_validate(normalized)})
        from backend.app.services.sample_asset_service import verify_sample_assets
        from backend.app.services.compiler_sample_player import has_sample_player
        self.validate_sample_capabilities(request.performance_export)
        request = resolve_export_lane_channels(request)
        request = request.model_copy(update={"performance_export": select_performance_csd_instruments(request)})
        sample_assets = request.performance_export.performance.config.sample_assets
        verify_sample_assets(sample_assets, self._gen_asset_service)
        asset_directory = PurePosixPath("assets" if request.samples_in_subfolder else ".")
        sample_filecodes = {}
        sample_files = []
        for sample in sorted({asset.playback.stored_name for asset in sample_assets.values()}):
            code = 1_000 + len(sample_filecodes)
            sample_filecodes[sample] = code
            sample_files.append(BundledAsset(self._gen_asset_service.resolve_audio_path(sample),
                                             str(asset_directory / f"soundin.{code}")))
        cartridges = {bank.digest: bank for instrument in request.performance_export.performance.config.instruments
                      for bank in instrument.dx7_banks.values()}
        bank_files = {str(asset_directory / f"dx7-{digest}.syx"): bank for digest, bank in cartridges.items()}
        base_name = self._sanitize_file_base_name(request.performance_export.performance.name)
        bundle_root = PurePosixPath(base_name)
        midi_file_name = f"{base_name}.mid"
        csd_file_name = f"{base_name}.csd"
        output_wave_name = f"{base_name}.wav"

        reserved_names = {PurePosixPath(file.archive_path).name for file in sample_files}
        reserved_names.update(PurePosixPath(path).name for path in bank_files)
        if not audio_rate:
            reserved_names.update(f"hrtf-{rate}-{side}.dat" for side in ("left", "right"))
        if not request.samples_in_subfolder:
            reserved_names.update({csd_file_name, midi_file_name, output_wave_name, "README.txt", "WARNINGS.txt"})
        # Csound 6 can interpret a string GEN01 argument as soundin.0. Use
        # numeric aliases consistently in packages with numeric readers.
        numeric = bool(sample_files) or any(node.opcode == "singer"
            for patch in request.performance_export.patch_definitions for node in patch.graph.nodes)
        bundle_index = _AssetBundleIndex(self._gen_asset_service, asset_directory, reserved_names, numeric=numeric)
        trim_branches = request.event_source == "score" and request.remove_unused_branches
        patch_definitions = request.performance_export.patch_definitions
        if not trim_branches:
            patch_definitions = self._rewrite_patch_definitions_for_export(patch_definitions, bundle_index)
        targets = self._build_compile_targets(
            performance_export=request.performance_export,
            patch_definitions=patch_definitions, sample_filecodes=sample_filecodes,
        )

        config = request.performance_export.performance.config
        from backend.app.services.compiler_mixer import normalize_audio_inputs
        graph, mixer = normalize_audio_inputs(targets, config.audio_graph, config.mixer, [b.level for b in config.instruments])
        config = config.model_copy(update={"audio_graph": graph, "mixer": mixer})

        playback_duration_seconds = self._playback_duration_seconds(request)
        controller_default_channels = tuple(
            sorted({target.midi_channel for target in targets if 1 <= target.midi_channel <= 16})
        ) or (1,)
        spline_capture = (SplineCapture(request, controller_default_channels, OFFLINE_RENDER_SR)
                          if request.event_source == "score" and request.use_original_controller_curves
                          and request.approximate_controller_curves else None)
        sample_cancels = []
        sampler_export = any(has_sample_player(target.patch) for target in targets)
        from backend.app.services.mixer_automation import capture_mixer_controls, mixer_bindings
        from backend.app.services.compiler_mixer import ResolvedMixerGraph, mixer_control_values, validate_mixer_assignments
        bindings = []
        if mixer.has_cc_assignments:
            manifest = ResolvedMixerGraph(targets, graph, live_bypass=False).manifest()
            validate_mixer_assignments(manifest, mixer)
            bindings = mixer_bindings(manifest, mixer)
        vocals = SingerTimeline(request, targets, config, exchange=not audio_rate and request.event_source == "midiFile")
        captured_events = self._capture_offline_midi_events(
            **({"vocals":vocals} if vocals.targets else {}),
            rate=rate,
            request=request,
            controller_default_channels=controller_default_channels,
            mixer_indices=frozenset(b.index for b in bindings) | frozenset(
                (t.controller_channel - 1) * 128 + cc for t in targets if t.always_on and t.controller_channel
                for cc in t.performance_controller_midi_ccs.values()),
            **({"spline_capture": spline_capture} if spline_capture is not None else {}),
            **({"sample_cancels": sample_cancels} if sampler_export else {}),
        )
        if trim_branches:
            # Each rack instance has its own graph copy and its own captured notes.
            # Resolve assets only after removing unreachable branch-local nodes.
            remove_unused_branches(targets, captured_events, self._compiler_service._opcode_service)
            for target in targets:
                self._rewrite_graph_asset_paths(target.patch.graph, bundle_index)
        # The native audio worker can use the installation's read-only spectra.
        # A portable CSD needs one pair, even when several inserts use it.
        spectra = []
        if not audio_rate and any(
            node.opcode == "hrtfmove2"
            for target in targets
            if target.assignment_id not in mixer.strips or not mixer.strips[target.assignment_id].bypass
            for node in target.patch.graph.nodes
        ):
            spectra = [BundledAsset(path, str(asset_directory / path.name)) for path in hrtf_files(rate)]
        mapped_targets = [
            (target.instance_id(index), target) for index, target in enumerate(targets, start=1)
            if target.performance_controller_midi_ccs
            and not (target.assignment_id in mixer.strips and mixer.strips[target.assignment_id].bypass)
        ]
        routes = {}
        mapped_timeline = captured_events
        mixer_initial, mixer_routes = {}, {}
        if mapped_targets or mixer.has_cc_assignments:
            if audio_rate:
                mapped_timeline = [replace(event, time_seconds=round(event.time_seconds * rate) / rate)
                                   for event in captured_events]
            elif request.event_source == "midiFile":
                # Coalesced ticks must use MIDI-file sequence ordering before
                # deduplication and before deciding which values are static.
                tempo = request.sequencer_config.timing.tempo_bpm
                tick_seconds = round(60_000_000 / tempo) / (1_000_000 * MIDI_TICKS_PER_QUARTER)
                sample_channels = {t.midi_channel for t in targets if has_sample_player(t.patch)}
                mapped_timeline = [event if (event.message[0] & 15) + 1 in sample_channels else
                                   replace(event, time_seconds=round(event.time_seconds * tempo * MIDI_TICKS_PER_QUARTER / 60)
                                           * tick_seconds) for event in captured_events]
        if bindings:
            mixer_initial, mixer_routes = capture_mixer_controls(bindings, mapped_timeline, mixer_control_values(manifest, mixer))
        if mapped_targets:
            notes = self._score_note_events(mapped_timeline, targets=targets, warnings=[])
            independent_voices = any(node.opcode.startswith(("event", "sched", "subinstr", "turnon", "alwayson"))
                                     for target in targets for node in target.patch.graph.nodes)
            routes = capture_controls(mapped_targets, mapped_timeline, notes, independent_voices=independent_voices)
        compile_artifact = self._compiler_service.compile_patch_bundle(
            targets=targets,
            midi_input="0",
            rtmidi_module="virtual",
            packaged_asset_paths=frozenset(asset.archive_path for asset in bundle_index.assets),
            hrtf_directory=asset_directory if spectra else None,
            performance_input_mode="score" if request.event_source == "score" else "midi",
            profile=CompilationProfile.OFFLINE, singer_files=bool(vocals.targets),
            external_controller_setter=True, offline_mixer=(mixer_initial, mixer_routes),
            engine_config=self._offline_engine_config(config.engine_config, rate),
            audio_graph=config.audio_graph,
            mixer=config.mixer,
        )

        sample_bindings = compile_artifact.manifest.get("sampleBindings", {})
        control_routes = OfflineControlRoutes(routes, compile_artifact.manifest.get("performanceControllers", {}),
            max_events=OFFLINE_CSD_EXPORT_MAX_MIDI_EVENTS - len(captured_events), mixer_routes=mixer_routes)
        from backend.app.services.audio_port_names import audio_port_names
        from backend.app.services.compiler_mixer import _reachable, OUTPUT
        graph = config.audio_graph
        continuous_source = False
        if graph is not None:
            resolved = ResolvedMixerGraph(targets, graph)
            continuous_source = any(t.always_on and not audio_port_names(t.patch.graph, opcode="inleta")
                and OUTPUT in _reachable("patch:"+t.assignment_id, resolved.adjacency) for t in targets)
        else:
            continuous_source = any(t.always_on and not audio_port_names(t.patch.graph, opcode="inleta")
                and any(node.opcode == "outs" for node in t.patch.graph.nodes) for t in targets)
        if not continuous_source and not sampler_export and not vocals.targets:
            self._raise_if_no_note_on_events(captured_events)

        warnings = list(compile_artifact.diagnostics)
        sample_lines, render_end, dropped = self._sample_score_lines(
            captured_events, sample_cancels, sample_bindings, playback_duration_seconds, rate,
        )
        if vocals.targets:
            lines, files = vocals.render(
                self._singer_assets, folder, bundle_index.reserve_filecode, compile_artifact.manifest.get("instrumentReferences", {}),
                audio_format="wav" if audio_rate else request.singer_audio_format,
                infer=self._infer, budget=self._quota, event_count=len(captured_events)+len(sample_lines),
            )
            sample_files.extend(BundledAsset(path,str(asset_directory / name)) for name,path in files.items())
            sample_lines.extend(lines)
            warnings.extend(sorted(vocals.warnings))
        if dropped:
            warnings.append(f"Sample Player skipped {dropped} attacks at the voice limit.")
        orchestra = compile_artifact.orc
        if control_routes.by_index:
            orchestra = control_routes.share_arithmetic(orchestra)
            headers = control_routes.table_header()
            if headers:
                first = re.search(r"^instr\b", orchestra, re.MULTILINE).start()
                orchestra = orchestra[:first] + "\n".join(headers) + "\n" + orchestra[first:]
            orchestra += "\n" + control_routes.setter(request.event_source == "score")
        if request.event_source == "score":
            spline_export = None
            known_starts = self._known_mapped_note_starts(compile_artifact.orc, targets)
            note_writes_cc = any(
                not target.always_on and any(node.opcode == "initc7" for node in target.patch.graph.nodes)
                for target in targets
            )
            if spline_capture is not None and not note_writes_cc:
                legato = compile_artifact.manifest.get("legatoInstanceIds", ())
                excluded = {index for index, group in routes.items() for identity, _, _, dynamic in group
                            if not dynamic and (not known_starts or identity in legato)}
                spline_export = SplineExport(spline_capture, captured_events,
                    self._score_controller_read_indices(compile_artifact.orc), set(control_routes.by_index), excluded)
                orchestra = spline_export.rewrite(orchestra, control_routes)
            score_lines, score_warnings = self._build_score_lines(
                manifest=compile_artifact.manifest,
                allow_continuous=continuous_source or sampler_export or bool(vocals.targets),
                events=captured_events,
                targets=targets,
                duration_seconds=render_end,
                timing=request.sequencer_config.timing,
                playback_start_step=request.sequencer_config.playback_start_step,
                orchestra=compile_artifact.orc,
                curve_indices=curve_controller_indices(request.sequencer_config.controller_tracks, controller_default_channels)
                    if request.approximate_controller_curves else set(),
                curve_tolerance=request.controller_curve_tolerance,
                spline_export=spline_export,
                control_routes=control_routes,
                sample_lines=sample_lines,
            )
            warnings.extend(score_warnings)
            if any(is_curve_score_line(line) for line in score_lines):
                orchestra += "\n" + "\n".join(curve_orchestra_lines(request.controller_curve_tolerance, control_routes, score_lines))

        orchestra, udo_files = bundle_index.extract_instrument_udos(orchestra, compile_artifact.orc)
        orchestra = orchestra.replace('chnget:k("vcs_cloud_bpm")', str(request.sequencer_config.timing.tempo_bpm))
        orchestra = self._rewrite_orc_for_offline_render(orchestra, rate)
        if audio_rate:
            controllers = control_routes.lines(self._score_controller_events(mapped_timeline), rate=rate)
            # Keep filenames, metadata and user-supplied options out of the executable wrapper.
            csd = "\n".join([
                "<CsoundSynthesizer>", "<CsOptions>", "-n -d -m0", "</CsOptions>",
                "<CsInstruments>", orchestra, "</CsInstruments>", "<CsScore>",
                "f 1 0 16384 10 1", *(line for _, line in controllers), *(line for _, line in sample_lines),
                f"f 0 {render_end + 1:.10f}", "e", "</CsScore>", "</CsoundSynthesizer>",
            ])
            return PreparedAudio(csd, captured_events, render_end, [*bundle_index.assets, *sample_files],
                                 udo_files, warnings, config.engine_config.zero_dbfs)
        if request.event_source == "score":
            compact = score_lines if vocals.targets else compact_score_macros(score_lines)
            if known_starts and not note_writes_cc and not vocals.targets:
                player, sequenced = sequence_score_patterns(
                    score_lines, timing=request.sequencer_config.timing,
                    playback_start_step=request.sequencer_config.playback_start_step,
                    playback_end_step=request.sequencer_config.playback_end_step, rate=rate,
                )
                if player:
                    # Account for the entire player and any lost opportunities
                    # to share p-fields in the original score.
                    sequenced = compact_score_macros(sequenced)
                    if len(player) + 1 + sum(len(s) + 1 for s in sequenced) < sum(len(s) + 1 for s in compact):
                        orchestra += "\n" + player
                        compact = sequenced
            csd = self._build_offline_score_csd(
                orc=orchestra,
                performance_title=request.performance_export.performance.name,
                performance_description=request.performance_export.performance.description,
                created_at=request.performance_export.exported_at,
                output_wave_name=output_wave_name,
                score_lines=compact,
                sample_directory=str(asset_directory) if sample_files or bundle_index.has_filecodes else None,
                score_controller_initializer_lines=self._score_controller_initializer_lines(captured_events),
            )
            readme = self._build_score_readme(
                bundle_directory_name=base_name,
                csd_file_name=csd_file_name,
                output_wave_name=output_wave_name,
                warnings=warnings,
            )
            midi_bytes = None
        else:
            csd = self._build_offline_midi_csd(
                orc=orchestra,
                performance_title=request.performance_export.performance.name,
                performance_description=request.performance_export.performance.description,
                created_at=request.performance_export.exported_at,
                midi_file_name=midi_file_name,
                output_wave_name=output_wave_name,
                duration_seconds=render_end,
                controller_score_lines=[line for _, line in control_routes.lines(
                    self._score_controller_events(mapped_timeline), rate=rate)],
                sample_lines=[line for _, line in sample_lines],
                sample_directory=str(asset_directory) if sample_files or bundle_index.has_filecodes else None,
            )
            midi_bytes = self._encode_midi_file(
                tempo_bpm=request.sequencer_config.timing.tempo_bpm,
                track_name=base_name,
                events=captured_events,
            )
            readme = self._build_readme(
                bundle_directory_name=base_name,
                csd_file_name=csd_file_name,
                midi_file_name=midi_file_name,
                output_wave_name=output_wave_name,
            )

        if bundle_index.assets or sample_files or bank_files or udo_files or spectra:
            location = "in the assets/ subfolder" if request.samples_in_subfolder else "beside the CSD"
            readme += f"\nKeep the bundled companion files {location}.\n"
        if spectra:
            readme += (
                "For binaural sound use stereo headphones. Keep the hrtfmove2 data files at 48 kHz.\n"
                "KEMAR measurements by Bill Gardner and Keith Martin, copyright 1994 MIT Media Lab.\n"
                "https://sound.media.mit.edu/resources/KEMAR.html\n"
            )
        if udo_files:
            readme += "The main CSD includes each user-defined instrument opcode from its .udo file. Instruments share these files.\n"
        if vocals.targets:
            readme += "\nSinger · dry stereo phrases at 48 kHz, with authored cuts and edge fades.\n"
            readme += "Editing MIDI notes alone cannot change baked words. Re-export from the editable native project.\n"
            readme += "\n".join(vocals.notes + (sorted(vocals.warnings) if midi_bytes else [])) + "\n"
        if sample_filecodes:
            readme += "Rendering includes any sample tails that continue after the selected range.\n"
            if midi_bytes is not None:
                readme += (
                    "The MIDI file includes the captured sampler notes for exchange. This CSD\n"
                    "uses the captured sampler events in its score to preserve one-shot tails\n"
                    "and source stops. Re-export from Orchestron to change the sampler part.\n"
                )

        if bank_files:
            readme += "\nDX7 bank assignments (original Yamaha cartridges):\n"
            for instrument in config.instruments:
                for slot, bank in sorted(instrument.dx7_banks.items(), key=lambda item: int(item[0])):
                    readme += f"{instrument.id or instrument.patch_id} / bank {slot} ({bank.name}): {asset_directory / ('dx7-' + bank.digest + '.syx')}\n"
        archive_buffer = output if output is not None else BytesIO()
        with zipfile.ZipFile(archive_buffer, mode="w", compression=zipfile.ZIP_DEFLATED) as archive:
            archive.writestr(str(bundle_root / csd_file_name), csd.encode("utf-8"))
            if midi_bytes is not None:
                archive.writestr(str(bundle_root / midi_file_name), midi_bytes)
            archive.writestr(str(bundle_root / "README.txt"), readme.encode("utf-8"))
            if warnings:
                archive.writestr(str(bundle_root / "WARNINGS.txt"), "\n".join(warnings).encode("utf-8"))
            for path, source in udo_files.items():
                archive.writestr(str(bundle_root / path), source)
            for path, bank in bank_files.items():
                archive.writestr(str(bundle_root / path), bank.raw)
            for asset in [*bundle_index.assets, *sample_files, *spectra]:
                archive.write(asset.source_path, str(bundle_root / asset.archive_path))

        return archive_buffer.getvalue() if output is None else None

    @staticmethod
    def validate_sample_capabilities(exported):
        definitions = {item.source_patch_id: item for item in exported.patch_definitions}
        for item in exported.performance.config.instruments:
            if item.sample_map is None or not item.sample_map.entries:
                continue
            definition = definitions.get(item.patch_id)
            if definition is None or definition.always_on or not any(
                node.opcode == "sample_player" for node in definition.graph.nodes
            ):
                raise ValueError(f"Rack instance {item.id or item.patch_id} has an incompatible sample map.")

    @staticmethod
    def _sample_score_lines(events, cancels, bindings, duration, rate=OFFLINE_RENDER_SR):
        if not bindings:
            return [], duration + OFFLINE_RENDER_RELEASE_TAIL_SECONDS, 0
        from backend.app.engine.sample_voices import SampleVoices, sample_owner_keys

        end = round(duration * rate)
        voices = SampleVoices(bindings, rate, 1)
        attacks = []
        timeline = [(round(e.time_seconds * rate), e.sequence, e) for e in events
                    if len(e.message) == 3 and (e.message[0] & 15) + 1 in bindings
                    and (e.message[0] & 0xf0 == 0x90 and e.message[2]
                         or e.message[0] & 0xf0 == 0xb0 and e.message[1] == 120)]
        timeline.extend(cancels)
        if len(events) + len(cancels) + len(timeline) > OFFLINE_CSD_EXPORT_MAX_MIDI_EVENTS:
            raise OfflineMidiExportBudgetExceededError("Sample Player export exceeds the event limit.")
        # Match live cancellation: queued attacks at or after a later enqueued
        # cancel are discarded before delivery. Earlier delivered tails ramp.
        cancel_deadlines = {}
        delivered = []
        for at, sequence, event in sorted(timeline, key=lambda item: item[1], reverse=True):
            if isinstance(event, frozenset):
                for source in event:
                    cancel_deadlines[source] = min(at, cancel_deadlines.get(source, at))
            elif event.message[0] & 0xf0 == 0x90 and any(
                cancel_deadlines.get(source, at + 1) <= at for source in sample_owner_keys(event.sample_source or event.source)
            ):
                continue
            delivered.append((at, sequence, event))
        for at, _, event in sorted(delivered, key=lambda item: item[:2]):
            if isinstance(event, frozenset):
                voices.cancel(at, sources=event)
            elif event.message[0] & 0xf0 == 0xb0:
                voices.cancel(at, sources=frozenset((event.sample_source or event.source,)), channel=(event.message[0] & 15) + 1)
            elif at < end and (voice := voices.attack(event.message, event.sample_source or event.source, at)) is not None:
                attacks.append(voice)
        render_end = max(end, max((voice.end for voice in attacks), default=0))
        lines = [(voice.start / rate, "i " + " ".join(str(field) if isinstance(field, int) else f"{field:.12f}"
                  for field in voice.pfields(rate, offline=True))) for voice in attacks]
        return lines, render_end / rate + OFFLINE_RENDER_RELEASE_TAIL_SECONDS, voices.dropped

    def _rewrite_patch_definitions_for_export(
        self,
        patch_definitions: list[ExportedPatchDefinition],
        bundle_index: "_AssetBundleIndex",
    ) -> list[ExportedPatchDefinition]:
        rewritten: list[ExportedPatchDefinition] = []
        for definition in patch_definitions:
            graph = definition.graph.model_copy(deep=True)
            self._rewrite_graph_asset_paths(graph, bundle_index)
            rewritten.append(
                definition.model_copy(
                    update={"graph": graph},
                    deep=True,
                )
            )
        return rewritten

    def _build_compile_targets(
        self,
        *,
        performance_export: PerformanceExportPayload,
        patch_definitions: list[ExportedPatchDefinition],
        sample_filecodes: dict[str, int] | None = None,
    ) -> list[PatchInstrumentTarget]:
        definition_by_id = {definition.source_patch_id: definition for definition in patch_definitions}
        targets: list[PatchInstrumentTarget] = []
        channels = performance_export.performance.config.controller_channels()
        for instrument in performance_export.performance.config.instruments:
            definition = definition_by_id.get(instrument.patch_id)
            if definition is None:
                raise ValueError(
                    f"Performance instrument references missing patch definition '{instrument.patch_id}'."
                )
            if definition.is_template:
                raise ValueError(
                    f"Patch definition '{definition.name}' is a template and cannot be exported as a performance instrument."
                )
            targets.append(
                PatchInstrumentTarget(
                    patch=PatchDocument(
                        id=definition.source_patch_id,
                        name=definition.name,
                        description=definition.description,
                        is_template=definition.is_template,
                        always_on=definition.always_on,
                        instrument_type=definition.instrument_type,
                        schema_version=definition.schema_version,
                        graph=definition.graph.model_copy(deep=True),
                    ),
                    midi_channel=0 if definition.always_on else instrument.midi_channel,
                    effect_controller_channel=channels[instrument.id] if definition.always_on else 0,
                    assignment_id=instrument.id,
                    performance_controller_values=dict(instrument.performance_controller_values),
                    performance_controller_midi_ccs=dict(instrument.performance_controller_midi_ccs),
                    always_on=definition.always_on,
                    dx7_banks=instrument.dx7_banks,
                    samples={
                        entry.note: performance_export.performance.config.sample_assets[entry.asset_id].playback
                        for entry in instrument.sample_map.entries
                    } if instrument.sample_map else {},
                    sample_filecodes=sample_filecodes or {},
                    effect_source_ids=tuple(instrument.effect_source_ids if definition.always_on else []),
                    effect_routes=tuple(
                        (route.source_id, route.channel) for route in instrument.effect_routes if definition.always_on
                    ),
                )
            )

        if not targets:
            raise ValueError("Performance export must include at least one assigned instrument.")

        return targets

    def _rewrite_graph_asset_paths(self, graph: PatchGraph, bundle_index: "_AssetBundleIndex") -> None:
        ui_layout = graph.ui_layout
        if not isinstance(ui_layout, dict):
            return

        gen_nodes = ui_layout.get("gen_nodes")
        if isinstance(gen_nodes, dict):
            for node_id, raw_node_config in list(gen_nodes.items()):
                if not isinstance(raw_node_config, dict):
                    continue
                updated = dict(raw_node_config)
                archive_path = self._resolve_bundled_archive_path(
                    updated,
                    bundle_index,
                    gen01=self._is_gen01_node_config(updated),
                    raw_path_error=(
                        f"GEN node '{node_id}' uses samplePath. Upload the audio file before exporting a performance CSD."
                    )
                    if self._is_gen01_node_config(updated)
                    else None,
                )
                if archive_path is None:
                    continue
                updated["samplePath"] = archive_path
                updated.pop("sampleAsset", None)
                gen_nodes[node_id] = updated

        bundled_file_nodes = set()
        for opcode in ("sfload", "adsyn"):
            file_nodes = ui_layout.get(f"{opcode}_nodes")
            if isinstance(file_nodes, dict):
                for node_id, raw_node_config in list(file_nodes.items()):
                    if not isinstance(raw_node_config, dict):
                        continue
                    updated = dict(raw_node_config)
                    if opcode == "adsyn":
                        asset = updated.get("sampleAsset")
                        if isinstance(asset, dict) and isinstance(asset.get("stored_name"), str):
                            validate_adsyn_analysis(self._gen_asset_service.resolve_audio_path(asset["stored_name"]))
                    archive_path = self._resolve_bundled_archive_path(
                        updated,
                        bundle_index,
                        raw_path_error=(
                            f"{opcode} node '{node_id}' uses samplePath. Upload the asset file before exporting a performance CSD."
                        ),
                    )
                    if archive_path is None:
                        continue
                    updated["samplePath"] = archive_path
                    updated.pop("sampleAsset", None)
                    file_nodes[node_id] = updated
                    bundled_file_nodes.add((opcode, node_id))

        for node in graph.nodes:
            if node.opcode not in {"sfload", "adsyn"}:
                continue
            if (node.opcode, node.id) in bundled_file_nodes:
                continue
            raw_filename = node.params.get("filename", node.params.get("ifilcod"))
            if raw_filename is not None and str(raw_filename).strip():
                raise ValueError(
                    f"{node.opcode} node '{node.id}' uses a raw filename parameter. "
                    "Upload the asset file before exporting a performance CSD."
                )

    def _resolve_bundled_archive_path(
        self,
        raw_node_config: dict[str, object],
        bundle_index: "_AssetBundleIndex",
        *,
        raw_path_error: str | None,
        gen01: bool = False,
    ) -> str | None:
        sample_asset = raw_node_config.get("sampleAsset")
        if isinstance(sample_asset, dict):
            stored_name = sample_asset.get("stored_name")
            if isinstance(stored_name, str) and stored_name.strip():
                return bundle_index.add_stored_asset(stored_name.strip(), gen01=gen01).archive_path

        sample_path = raw_node_config.get("samplePath")
        if isinstance(sample_path, str) and sample_path.strip():
            if raw_path_error is not None:
                raise ValueError(raw_path_error)

        return None

    @staticmethod
    def _is_gen01_node_config(raw_node_config: dict[str, object]) -> bool:
        routine_name = raw_node_config.get("routineName")
        if isinstance(routine_name, str):
            normalized = routine_name.strip().lower()
            if normalized:
                return normalized in {"1", "gen1", "gen01"}

        routine_number = raw_node_config.get("routineNumber")
        if isinstance(routine_number, bool):
            return int(routine_number) == 1
        if isinstance(routine_number, int | float):
            return abs(round(routine_number)) == 1
        if isinstance(routine_number, str):
            try:
                return abs(round(float(routine_number.strip()))) == 1
            except ValueError:
                return False
        return False

    @staticmethod
    def _offline_engine_config(engine_config: EngineConfig, rate=OFFLINE_RENDER_SR) -> EngineConfig:
        payload = engine_config.model_dump(by_alias=True)
        payload.update(
            {
                "sr": rate,
                "control_rate": rate,
                "ksmps": OFFLINE_RENDER_KSMPS,
            }
        )
        return EngineConfig.model_validate(payload)

    @staticmethod
    def _rewrite_orc_for_offline_render(orc: str, rate=OFFLINE_RENDER_SR) -> str:
        rewritten = re.sub(r"^sr\s*=\s*\d+\s*$", f"sr = {rate}", orc, count=1, flags=re.MULTILINE)
        rewritten = re.sub(
            r"^ksmps\s*=\s*\d+\s*$",
            f"ksmps = {OFFLINE_RENDER_KSMPS}",
            rewritten,
            count=1,
            flags=re.MULTILINE,
        )
        return rewritten

    @staticmethod
    def _build_offline_midi_csd(
        *,
        orc: str,
        performance_title: str,
        performance_description: str,
        created_at: str,
        midi_file_name: str,
        output_wave_name: str,
        duration_seconds: float,
        controller_score_lines: list[str] | None = None,
        sample_lines: list[str] | None = None,
        sample_directory: str | None = None,
    ) -> str:
        return "\n".join(
            [
                PerformanceExportService._build_csd_header(
                    performance_title=performance_title,
                    performance_description=performance_description,
                    created_at=created_at,
                ),
                "<CsoundSynthesizer>",
                "<CsOptions>",
                f"-d -W -f -o {output_wave_name} -F {midi_file_name}" + (f" --env:SSDIR={sample_directory}" if sample_directory else ""),
                "</CsOptions>",
                "<CsInstruments>",
                orc,
                "</CsInstruments>",
                "<CsScore>",
                "f 1 0 16384 10 1",
                *(controller_score_lines or []),
                *(sample_lines or []),
                f"f 0 {PerformanceExportService._format_duration(duration_seconds)}",
                "</CsScore>",
                "</CsoundSynthesizer>",
            ]
        )

    @staticmethod
    def _build_offline_score_csd(
        *,
        orc: str,
        performance_title: str,
        performance_description: str,
        created_at: str,
        output_wave_name: str,
        score_lines: list[str],
        score_controller_initializer_lines: list[str] | None = None,
        sample_directory: str | None = None,
    ) -> str:
        return "\n".join(
            [
                PerformanceExportService._build_csd_header(
                    performance_title=performance_title,
                    performance_description=performance_description,
                    created_at=created_at,
                ),
                "<CsoundSynthesizer>",
                "<CsOptions>",
                f"-d -W -f -o {output_wave_name}" + (f" --env:SSDIR={sample_directory}" if sample_directory else ""),
                "</CsOptions>",
                "<CsInstruments>",
                orc,
                *(score_controller_initializer_lines or []),
                "</CsInstruments>",
                "<CsScore>",
                *score_lines,
                "</CsScore>",
                "</CsoundSynthesizer>",
            ]
        )

    @staticmethod
    def _build_csd_header(
        *,
        performance_title: str,
        performance_description: str,
        created_at: str,
    ) -> str:
        def xml_comment_value(value: str) -> str:
            escaped = "".join(
                character if ord(character) >= 32 and character not in "\x7f" else f"\\x{ord(character):02x}"
                for character in value
            )
            escaped = escaped.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
            escaped = escaped.replace("--", "- -")
            return escaped

        description_lines = performance_description.splitlines() or [""]
        return "\n".join(
            [
                "<!--",
                f"Performance: {xml_comment_value(performance_title)}",
                f"Description: {xml_comment_value(description_lines[0])}",
                *(f"  {xml_comment_value(line)}" for line in description_lines[1:]),
                f"Created: {xml_comment_value(created_at)}",
                "",
                "This CSD was created with Orchestron.",
                "Design instruments visually and hear ideas take shape.",
                "Build expressive performances with sequencers, arpeggiators, live controls, and flexible audio routing.",
                "Export portable Csound projects for rendering, sharing, and further sound design.",
                "",
                "GitHub: https://github.com/thomassresearch/orchestron",
                "-->",
            ]
        )

    def _capture_offline_midi_events(
        self,
        *,
        request: PerformanceCsdExportRequest,
        controller_default_channels: tuple[int, ...],
        spline_capture: SplineCapture | None = None,
        mixer_indices: frozenset[int] = frozenset(),
        rate=OFFLINE_RENDER_SR,
        sample_cancels=None,
        vocals=None,
    ) -> list[CapturedMidiEvent]:
        capture = _MidiCaptureService(max_events=OFFLINE_CSD_EXPORT_MAX_MIDI_EVENTS, sample_cancels=sample_cancels, rate=rate)
        self._append_initial_midi_controller_events(
            capture=capture,
            request=request,
        )
        router = PerformanceMidiRouter(
            enqueue_timestamped_midi=capture.enqueue_timestamped_midi,
            mixer_receives_cc=mixer_indices.__contains__,
            current_engine_sample=lambda: capture.current_sample,
            output_name="offline-export",
            cancel_sample_sources=capture.cancel_sample_sources if sample_cancels is not None else None,
        )
        runtime = SessionSequencerRuntime(
            session_id="performance-export",
            clock_mode="offline",
            clock=lambda: capture.current_time_seconds,
            midi_service=router,  # type: ignore[arg-type]
            midi_input_selector="offline-export",
            controller_default_channels=controller_default_channels,
            publish_event=lambda _event_type, _payload: None,
        )
        runtime.configure(request.sequencer_config)
        router.configure(
            request.sequencer_config.arpeggiators,
            tempo_bpm=request.sequencer_config.timing.tempo_bpm,
        )

        router.set_transport(beat=0, running=True, sample=0,
                             bar_beats=request.sequencer_config.timing.meter_numerator)
        scheduled_time = 0.0
        deadline = _monotonic_seconds() + OFFLINE_CSD_EXPORT_MAX_WALL_SECONDS
        observe = spline_capture.observe if spline_capture else None
        runtime.start()
        if vocals:
            vocals.attach(runtime)

        try:
            while True:
                if _monotonic_seconds() > deadline:
                    raise OfflineMidiExportTimeoutError(
                        "Offline performance CSD export MIDI generation exceeded "
                        f"{OFFLINE_CSD_EXPORT_MAX_WALL_SECONDS:.1f} seconds."
                    )
                capture.current_time_seconds = scheduled_time
                capture.current_sample = int(round(scheduled_time * rate))
                block_start_sample = capture.current_sample
                if vocals and runtime._running:
                    vocals.observe(scheduled_time)
                duration = runtime.step_offline(scheduled_time, observe)
                if duration is None:
                    break
                scheduled_time += duration
                if vocals:
                    vocals.advance(scheduled_time)
                block_end_sample = int(round(scheduled_time * rate))
                router.advance_render_block(
                    block_start_sample=block_start_sample,
                    block_end_sample=max(block_start_sample + 1, block_end_sample),
                    sample_rate=rate,
                    tempo_bpm=request.sequencer_config.timing.tempo_bpm,
                )
                capture.current_time_seconds = scheduled_time
                capture.current_sample = block_end_sample
                capture.raise_if_event_budget_exceeded()
        finally:
            router.shutdown()
        capture.raise_if_event_budget_exceeded()
        if spline_capture is not None:
            spline_capture.finish(capture.current_sample)

        consumed_channels = {arp.input_channel for arp in request.sequencer_config.arpeggiators}
        for source, message in runtime.finish_offline(consumed_channels):
            capture._append_event(time_seconds=scheduled_time, message=message, source=source)
            capture.raise_if_event_budget_exceeded()

        if vocals:
            capture.events = vocals.route(capture.events)
        # Live delivery retains a shared pitch until its last lane releases it.
        # Scheduled attacks and releases can arrive from different producers out of time order.
        config = request.sequencer_config
        channels = Counter(t.midi_channel for t in [*config.tracks, *config.score_tracks])
        channels.update(a.target_channel for a in config.arpeggiators)
        shared = {channel for channel, count in channels.items() if count > 1}
        if not shared:
            return capture.events
        gate = LaneOutputGate()
        delivered = []
        for event in sorted(capture.events, key=lambda e: (e.time_seconds, e.sequence)):
            if (event.message[0] & 15) + 1 not in shared:
                delivered.append(event)
            elif gate.allows(event.source, event.message):
                delivered.append(event)
                delivered.extend([event] * gate.take_deferred_releases(event.message))
        return delivered

    @staticmethod
    def _append_initial_midi_controller_events(
        *,
        capture: _MidiCaptureService,
        request: PerformanceCsdExportRequest,
    ) -> None:
        controller_values: dict[tuple[int, int], int] = {}
        for controller in request.midi_controllers:
            if not controller.enabled:
                continue
            for channel in controller.target_channels:
                controller_values[(channel, int(controller.controller_number))] = int(controller.value)

        if not controller_values:
            return

        for (channel, controller_number), value in controller_values.items():
            capture._append_event(
                time_seconds=0.0,
                source="manual",
                message=[0xB0 + (channel - 1), controller_number, value],
            )

    def _raise_if_no_note_on_events(self, events: list[CapturedMidiEvent]) -> None:
        if not self._has_note_on_events(events):
            raise OfflineMidiExportNoNoteEventsError(
                "Offline performance CSD export generated no MIDI note-on events. "
                "Enable at least one sequencer or arranger track before exporting."
            )

    @staticmethod
    def _mapped_controller_lines(events, targets, manifest, *, midi_tempo=None, note_events=None, rate=OFFLINE_RENDER_SR):
        routes = {}
        read_times = {}
        note_times_by_channel = defaultdict(set)
        note_times_by_pitch = defaultdict(lambda: defaultdict(set))
        for note in note_events or ():
            note_times_by_channel[note.midi_channel].add(note.start_seconds)
            note_times_by_pitch[note.midi_channel][note.note].add(note.start_seconds)
        note_times_by_channel = {channel: sorted(times) for channel, times in note_times_by_channel.items()}
        bindings = manifest.get("performanceControllers", {})
        channel_indices = {binding["channel"]: index for index, binding in enumerate(
            binding for controllers in bindings.values() for binding in controllers.values())}
        for index, target in enumerate(targets, 1):
            identity = target.instance_id(index)
            definitions = {d.node_id: d for d in controller_definitions(target.patch.graph)}
            note_filters = controller_note_filters(target.patch.graph) if note_events is not None else {}
            for node, cc in target.performance_controller_midi_ccs.items():
                binding = bindings.get(identity, {}).get(node)
                if binding:
                    slot = channel_indices[binding["channel"]]
                    routes.setdefault((target.controller_channel, cc), []).append((slot, definitions[node]))
                    # Legato voices reinitialize after their note collector runs;
                    # retain their full stream rather than infer phrase timing.
                    if note_events is not None and not target.always_on and identity not in manifest.get("legatoInstanceIds", []):
                        pitches = note_filters.get(node)
                        read_times[slot] = (note_times_by_channel.get(target.midi_channel, []) if pitches is None else
                            sorted({time for pitch in pitches for time in note_times_by_pitch[target.midi_channel][pitch]}))
        result = []
        def event_time(event):
            if midi_tempo is None or (event.message[0] & 15) + 1 in manifest.get("sampleBindings", {}):
                return event.time_seconds
            tick = round(event.time_seconds * max(1, midi_tempo) * MIDI_TICKS_PER_QUARTER / 60)
            tempo_us = max(1, round(60_000_000 / max(1, midi_tempo)))
            return tick * tempo_us / (1_000_000 * MIDI_TICKS_PER_QUARTER)
        started = _monotonic_seconds()
        for event in sorted(events, key=lambda item: (event_time(item), item.sequence)):
            status, cc, value = event.message
            if status & 0xF0 != 0xB0:
                continue
            for channel, definition in routes.get(((status & 15) + 1, cc), ()):
                if len(events) + len(result) >= OFFLINE_CSD_EXPORT_MAX_MIDI_EVENTS:
                    raise OfflineMidiExportBudgetExceededError("Mapped performance controllers exceed the offline event limit.")
                if _monotonic_seconds() - started > OFFLINE_CSD_EXPORT_MAX_WALL_SECONDS:
                    raise OfflineMidiExportTimeoutError("Mapped performance controllers exceeded the export time limit.")
                time = event_time(event)
                mapped = controller_midi_value(value, definition)
                result.append((time, channel, mapped))
        if read_times:
            result = PerformanceExportService._compact_mapped_controller_events(result, read_times)
        return [(time, f'i 1 {time:.10f} {1 / rate:.10f} {channel} {mapped:.17g}')
                for time, channel, mapped in result]

    @staticmethod
    def _compact_mapped_controller_events(events, read_times):
        """Keep exact I-rate snapshots, without moving or approximating a write."""
        by_slot = defaultdict(list)
        for index, (time, slot, value) in enumerate(events):
            by_slot[slot].append((time, index, value))
        retained = set()
        # Score notes use six decimal places, setters ten. Keep both sides of
        # coincident sample boundaries, including the value preceding the guard.
        guard = 2 / OFFLINE_RENDER_SR
        for slot, stream in by_slot.items():
            if slot not in read_times:
                retained.update(index for _, index, _ in stream)
                continue
            times = [time for time, _, _ in stream]
            chosen = {index for index, time in enumerate(times) if time == 0}
            chosen.add(len(stream) - 1)  # Preserve final/reset state as well.
            for time in read_times[slot]:
                first = bisect_left(times, time - guard)
                last = bisect_right(times, time + guard)
                chosen.update(range(max(0, first - 1), last))
            previous = None
            for index in sorted(chosen):
                time, original_index, value = stream[index]
                if time == 0 or value != previous:
                    retained.add(original_index)
                    previous = value
        return [event for index, event in enumerate(events) if index in retained]

    @staticmethod
    def _score_controller_read_indices(orchestra: str) -> set[int] | None:
        """Recognize literal emitted reads; unknown/dynamic access retains all CCs.

        Inspect the compiled orchestra, including continuous/routed instruments,
        rather than assuming a CC is unused because its MIDI channel has no notes.
        """
        array = re.escape(SCORE_CONTROLLER_ARRAY_NAME)
        indices = set()
        for line in orchestra.splitlines():
            code = line.split(";", 1)[0].strip()
            if SCORE_CONTROLLER_ARRAY_NAME not in code:
                continue
            # Remove only an assignment destination, still inspecting its RHS.
            code = re.sub(rf"^{array}\[[^\[\]]*\]\s+(?:init\s+|=\s*)", "", code)
            for match in re.finditer(rf"{array}\[(\d+)\]", code):
                indices.add(int(match[1]))
            if SCORE_CONTROLLER_ARRAY_NAME in re.sub(rf"{array}\[\d+\]", "", code):
                return None
        return indices

    @staticmethod
    def _known_mapped_note_starts(orchestra, targets):
        code = "\n".join(line.split(";", 1)[0] for line in (orchestra or "").splitlines())
        # The built-in phrase gate reinitializes only on an attack after a gap.
        code = re.sub(r"^\s*reinit VCS_LEGATO_PHRASE\s*$", "", code, flags=re.MULTILINE)
        return not re.search(r"\b(?:reinit|event\w*|schedule\w*|schedk?when)\b", code) and not any(
            node.opcode.startswith(("chnget", "chnset")) or node.opcode in {"alwayson", "turnon"}
            for target in targets for node in target.patch.graph.nodes)

    def _build_score_lines(
        self,
        *,
        events: list[CapturedMidiEvent],
        targets: list[PatchInstrumentTarget],
        duration_seconds: float,
        timing: SessionSequencerTimingConfig,
        playback_start_step: int = 0,
        manifest: dict | None = None,
        allow_continuous: bool = False,
        orchestra: str | None = None,
        curve_indices: set[int] | None = None,
        curve_tolerance: int = DEFAULT_CURVE_TOLERANCE,
        spline_export: SplineExport | None = None,
        control_routes: OfflineControlRoutes | None = None,
        sample_lines: list[tuple[float, str]] | None = None,
    ) -> tuple[list[str], list[str]]:
        warnings: list[str] = []
        note_events = self._score_note_events(events, targets=targets, warnings=warnings, manifest=manifest)
        if not note_events and not allow_continuous:
            raise OfflineMidiExportNoNoteEventsError(
                "Offline performance CSD score export generated no playable score note events. "
                "Enable at least one sequencer or arranger track targeting an assigned instrument."
            )

        # A note-triggered initc7 can overwrite shared CC state between captured
        # messages (including via legato voice scheduling). Its channel/CC inputs
        # can be expressions, so conservatively retain all writes in that case.
        # Always-on initializers run at startup, whose writes are retained below.
        deduplicate_controllers = not any(
            not target.always_on and any(node.opcode == "initc7" for node in target.patch.graph.nodes)
            for target in targets
        )
        controller_events = self._score_controller_events(events, deduplicate=deduplicate_controllers)
        used_indices = self._score_controller_read_indices(orchestra) if orchestra is not None else None
        mapped_indices = set(control_routes.by_index) if control_routes else set()
        if used_indices is not None:
            needed = used_indices | mapped_indices
            controller_events = [event for event in controller_events if event.time_seconds == 0 or
                                 OrchestraEmitter.score_controller_index(event.midi_channel, event.controller_number)
                                 in needed]
        if spline_export is not None:
            controller_events = [event for event in controller_events if event.time_seconds == 0 or
                not spline_export.owns(event)]
        curve_lines = []
        if curve_indices and deduplicate_controllers:
            if control_routes:
                # Discrete thresholds and note initialization need exact MIDI steps.
                exact = {i for i, group in control_routes.by_index.items()
                         if any(not c.dynamic or c.discrete for c in group)}
                curve_indices = curve_indices - exact
            controller_events, curve_lines = approximate_controller_events(
                controller_events, curve_indices, OFFLINE_RENDER_SR, tolerance=curve_tolerance,
            )
            if curve_lines:
                warnings.append("SCORE controller curves use piecewise linear linseg approximation "
                                f"with a maximum error of {curve_tolerance} MIDI "
                                f"{'unit' if curve_tolerance == 1 else 'units'} (0–127) at 48 kHz/ksmps=1. "
                                "Step lanes, abrupt jumps, resets and mapped I-rate values retain exact events.")
        setter_duration = 1.0 / float(OFFLINE_RENDER_SR)
        lines = ["f 1 0 16384 10 1"]
        # Independently scheduled/reinitialized notes can read between captured
        # attacks. Unknown scheduling keeps the original mapped stream too.
        known_note_starts = self._known_mapped_note_starts(orchestra, targets)
        if control_routes is None:
            timed_lines = self._mapped_controller_lines(events, targets, manifest or {},
                note_events=note_events if known_note_starts and not sample_lines else None)
        else:
            reads = {}
            if known_note_starts and not sample_lines and used_indices is not None:
                notes_by_channel = defaultdict(list)
                for note in note_events:
                    notes_by_channel[note.midi_channel].append(note)
                for target in targets:
                    filters = controller_note_filters(target.patch.graph)
                    channel_notes = notes_by_channel[target.midi_channel]
                    phrase_starts = None
                    if target.assignment_id in (manifest or {}).get("legatoInstanceIds", ()):
                        # Strictly overlapping collectors keep the phrase gate
                        # open. Guard touching notes against score/sample rounding.
                        phrase_starts = {0.0}
                        occupied_until = -1.0
                        for note in channel_notes:
                            if note.start_seconds >= occupied_until - 2 / OFFLINE_RENDER_SR:
                                phrase_starts.add(note.start_seconds)
                            occupied_until = max(occupied_until, note.start_seconds + note.duration_seconds)
                    for node, cc in target.performance_controller_midi_ccs.items():
                        index = (target.controller_channel - 1) * 128 + cc
                        consumers = control_routes.by_index.get(index, ())
                        if index in used_indices or not consumers or any(c.dynamic for c in consumers):
                            continue
                        pitches = filters.get(node)
                        observed = reads.setdefault(index, set())
                        if phrase_starts is not None:
                            observed.update(phrase_starts)
                        else:
                            observed.update(n.start_seconds for n in channel_notes if pitches is None or n.note in pitches)
            timed_lines = control_routes.lines(controller_events,
                rate=OFFLINE_RENDER_SR, score=True, raw_indices=used_indices,
                compact=self._compact_mapped_controller_events, note_times=reads)
        if spline_export is not None:
            if spline_export.raw_indices - spline_export.dynamic_indices:
                timed_lines.append((0, f"i {SPLINE_INSTRUMENT} 0 {duration_seconds:.10f}"))
            for index in sorted(spline_export.dynamic_indices):
                timed_lines.append((0, f"i 1 0 {setter_duration:.10f} -1 {spline_export.routes[index]} 0 0 -1"))
        timed_lines.extend(curve_lines)

        for event in controller_events:
            index = OrchestraEmitter.score_controller_index(event.midi_channel, event.controller_number)
            if index in mapped_indices:
                continue
            timed_lines.append((
                event.time_seconds,
                "i "
                f"{self._format_score_instrument_ref(OrchestraEmitter.score_controller_instrument_ref())} "
                f"{self._format_score_number(event.time_seconds)} "
                f"{self._format_score_number(setter_duration)} "
                f"{index} {event.value}",
            ))

        legato_refs = {manifest["noteInstrumentReferences"][identity]
                       for identity in manifest.get("legatoInstanceIds", [])} if manifest else set()
        for event in note_events:
            phrase_fields = f" {event.sequence + 1} {event.midi_channel}" if event.instrument_ref in legato_refs else ""
            timed_lines.append((
                event.start_seconds,
                "i "
                f"{self._format_score_instrument_ref(event.instrument_ref)} "
                f"{self._format_score_number(event.start_seconds)} "
                f"{self._format_score_number(event.duration_seconds)} "
                f"{event.note} {event.velocity}{phrase_fields}",
            ))

        timed_lines.extend(sample_lines or [])

        # Master bars use quarter-note transport beats, like the arranger ruler;
        # local track meters, subdivisions and speed ratios do not change them.
        beat_seconds = 60.0 / timing.tempo_bpm
        measure_seconds = timing.meter_numerator * beat_seconds
        start_seconds = playback_start_step / TRANSPORT_STEPS_PER_BEAT * beat_seconds
        previous_measure = None
        # Stable sorting retains controller ordering and puts setters before notes
        # at the same time, while grouping all score statements chronologically.
        for time_seconds, line in sorted(timed_lines, key=lambda item: item[0]):
            # Captured attacks are rounded to samples. Tolerate half a sample so
            # an exact bar boundary cannot fall into the preceding measure.
            measure = int((start_seconds + time_seconds + 0.5 / OFFLINE_RENDER_SR) / measure_seconds)
            if measure != previous_measure:
                elapsed_seconds = int(max(0.0, measure * measure_seconds - start_seconds) + 1e-9)
                minutes, seconds = divmod(elapsed_seconds, 60)
                lines.extend(["", f"; Measure {measure + 1} | {minutes:02d}:{seconds:02d}"])
                previous_measure = measure
            lines.append(line)

        lines.append("")
        lines.append(f"f 0 {self._format_duration(duration_seconds)}")
        return lines, warnings

    def _score_note_events(
        self,
        events: list[CapturedMidiEvent],
        *,
        targets: list[PatchInstrumentTarget],
        warnings: list[str],
        manifest: dict | None = None,
    ) -> list[ScoreNoteEvent]:
        channel_to_instrument_ref = self._score_instrument_ref_by_channel(targets)
        if manifest and manifest.get("instrumentReferences"):
            references = manifest.get("noteInstrumentReferences", manifest["instrumentReferences"])
            channel_to_instrument_ref = {t.midi_channel: references[t.instance_id(index)]
                                         for index, t in enumerate(targets, 1) if t.midi_channel > 0 and not has_singer(t.patch)}
        open_notes: dict[tuple[int, int], list[tuple[float, int, int]]] = {}
        score_events: list[ScoreNoteEvent] = []
        skipped_channels: set[int] = set()
        end_time = max((event.time_seconds for event in events), default=0.0)

        def close_note(channel: int, note: int, time_seconds: float) -> None:
            queue = open_notes.get((channel, note))
            if not queue:
                return
            start_seconds, velocity, sequence = queue.pop(0)
            if not queue:
                open_notes.pop((channel, note), None)
            instrument_ref = channel_to_instrument_ref.get(channel)
            if instrument_ref is None:
                skipped_channels.add(channel)
                return
            score_events.append(
                ScoreNoteEvent(
                    instrument_ref=instrument_ref,
                    start_seconds=start_seconds,
                    duration_seconds=max(1.0 / float(OFFLINE_RENDER_SR), time_seconds - start_seconds),
                    midi_channel=channel,
                    note=note,
                    velocity=velocity,
                    sequence=sequence,
                )
            )

        def close_channel_notes(channel: int, time_seconds: float) -> None:
            channel_keys = sorted(key for key in open_notes if key[0] == channel)
            for _channel, note in channel_keys:
                while open_notes.get((channel, note)):
                    close_note(channel, note, time_seconds)

        for event in sorted(events, key=lambda item: (item.time_seconds, self._message_priority(item.message), item.sequence)):
            message = event.message
            if len(message) < 3:
                continue
            status = message[0] & 0xF0
            channel = (message[0] & 0x0F) + 1
            if channel in (manifest or {}).get("sampleBindings", {}):
                continue
            data_1 = int(message[1])
            data_2 = int(message[2])
            if status == 0x90 and data_2 > 0:
                open_notes.setdefault((channel, data_1), []).append((event.time_seconds, data_2, event.sequence))
            elif status in {0x80, 0x90}:
                close_note(channel, data_1, event.time_seconds)
            elif status == 0xB0 and data_1 in {120, 123}:
                close_channel_notes(channel, event.time_seconds)

        for channel, note in sorted(list(open_notes)):
            while open_notes.get((channel, note)):
                close_note(channel, note, end_time)

        if skipped_channels:
            warnings.append(
                "Score CSD export skipped note events on unassigned MIDI channel(s): "
                + ", ".join(str(channel) for channel in sorted(skipped_channels))
                + "."
            )
        return sorted(
            score_events,
            key=lambda item: (
                item.start_seconds,
                self._format_score_instrument_ref(item.instrument_ref),
                item.note,
                item.velocity,
            ),
        )

    @staticmethod
    def _score_controller_events(
        events: list[CapturedMidiEvent], *, deduplicate: bool = True,
    ) -> list[ScoreControllerEvent]:
        controller_events: list[ScoreControllerEvent] = []
        last_values: dict[tuple[int, int], int] = {}
        # Deduplicate after merging all sources, never per lane: another lane may
        # have changed the same channel/CC since this lane's previous message.
        for event in sorted(events, key=lambda item: (item.time_seconds, item.sequence)):
            message = event.message
            if len(message) < 3 or (message[0] & 0xF0) != 0xB0:
                continue
            controller_number = int(message[1])
            if controller_number in {120, 123}:
                continue
            midi_channel = (message[0] & 0x0F) + 1
            value = int(message[2])
            key = (midi_channel, controller_number)
            # Keep the first write even when it is zero. Retain every time-zero
            # write so patch startup initialization is overridden as before.
            if deduplicate and event.time_seconds > 0 and last_values.get(key) == value:
                continue
            last_values[key] = value
            controller_events.append(
                ScoreControllerEvent(
                    time_seconds=event.time_seconds,
                    midi_channel=midi_channel,
                    controller_number=controller_number,
                    value=value,
                    sequence=event.sequence,
                )
            )
        return controller_events

    @staticmethod
    def _score_controller_initializer_lines(events: list[CapturedMidiEvent]) -> list[str]:
        initial_values: dict[int, int] = {}
        for event in sorted(events, key=lambda item: item.sequence):
            if event.time_seconds > 0:
                continue
            message = event.message
            if len(message) < 3 or (message[0] & 0xF0) != 0xB0:
                continue
            controller_number = int(message[1])
            if controller_number in {120, 123}:
                continue
            midi_channel = (message[0] & 0x0F) + 1
            index = OrchestraEmitter.score_controller_index(midi_channel, controller_number)
            initial_values[index] = int(message[2])

        if not initial_values:
            return []

        return [
            "; score controller initial state",
            *[
                f"{SCORE_CONTROLLER_ARRAY_NAME}[{index}] init {value}"
                for index, value in sorted(initial_values.items())
            ],
        ]

    @staticmethod
    def _score_instrument_ref_by_channel(targets: list[PatchInstrumentTarget]) -> dict[int, str]:
        mapping: dict[int, str] = {}
        for instrument_number, target in enumerate(targets, start=1):
            if target.midi_channel <= 0 or has_singer(target.patch):
                continue
            # Named instruments are still assigned stable numeric ids by Csound in
            # declaration order; numeric score events are compatible with older
            # Csound versions that reject quoted instrument names in CsScore.
            mapping[target.midi_channel] = str(instrument_number)
        return mapping

    @staticmethod
    def _format_score_instrument_ref(value: str) -> str:
        if re.fullmatch(r"\d+", value):
            return value
        return OrchestraEmitter._format_csound_string(value)

    @staticmethod
    def _has_note_on_events(events: list[CapturedMidiEvent]) -> bool:
        return any(
            len(event.message) >= 3
            and (event.message[0] & 0xF0) == 0x90
            and event.message[2] > 0
            for event in events
        )

    @staticmethod
    def _encode_midi_file(
        *,
        tempo_bpm: int,
        track_name: str,
        events: list[CapturedMidiEvent],
    ) -> bytes:
        tempo_microseconds = max(1, round(60_000_000 / max(1, tempo_bpm)))
        header = (
            b"MThd"
            + (6).to_bytes(4, byteorder="big")
            + (1).to_bytes(2, byteorder="big")
            + (2).to_bytes(2, byteorder="big")
            + MIDI_TICKS_PER_QUARTER.to_bytes(2, byteorder="big")
        )

        tempo_track = PerformanceExportService._encode_track(
            [
                (0, PerformanceExportService._track_name_meta(f"{track_name} tempo")),
                (0, b"\xFF\x51\x03" + tempo_microseconds.to_bytes(3, byteorder="big")),
            ]
        )

        midi_events: list[tuple[int, int, bytes]] = []
        for event in events:
            tick = max(
                0,
                round((event.time_seconds * max(1, tempo_bpm) * MIDI_TICKS_PER_QUARTER) / 60.0),
            )
            midi_events.append((tick, event.sequence, event.message))

        midi_events.sort(key=lambda item: (item[0], PerformanceExportService._message_priority(item[2]), item[1]))
        performance_track = PerformanceExportService._encode_track(
            [
                (0, PerformanceExportService._track_name_meta(track_name)),
                *((tick, message) for tick, _sequence, message in midi_events),
            ]
        )
        return header + tempo_track + performance_track

    @staticmethod
    def _encode_track(events: list[tuple[int, bytes]]) -> bytes:
        data = bytearray()
        last_tick = 0
        for tick, payload in events:
            delta = max(0, int(tick) - last_tick)
            data.extend(PerformanceExportService._encode_variable_length(delta))
            data.extend(payload)
            last_tick = max(last_tick, int(tick))
        data.extend(b"\x00\xFF\x2F\x00")
        return b"MTrk" + len(data).to_bytes(4, byteorder="big") + bytes(data)

    @staticmethod
    def _encode_variable_length(value: int) -> bytes:
        remaining = max(0, int(value))
        buffer = [remaining & 0x7F]
        remaining >>= 7
        while remaining > 0:
            buffer.insert(0, (remaining & 0x7F) | 0x80)
            remaining >>= 7
        return bytes(buffer)

    @staticmethod
    def _track_name_meta(value: str) -> bytes:
        encoded = value.encode("utf-8")
        return b"\xFF\x03" + PerformanceExportService._encode_variable_length(len(encoded)) + encoded

    @staticmethod
    def _message_priority(message: bytes) -> int:
        if not message:
            return 4
        status = message[0] & 0xF0
        if status == 0x80:
            return 0
        if status == 0x90 and len(message) >= 3 and message[2] == 0:
            return 0
        if status == 0xB0 and len(message) >= 2 and message[1] in {120, 123}:
            return 1
        if status == 0xB0:
            return 2
        if status == 0x90:
            return 3
        return 4

    @staticmethod
    def _playback_duration_seconds(request: PerformanceCsdExportRequest) -> float:
        transport_steps = max(
            1,
            request.sequencer_config.playback_end_step - request.sequencer_config.playback_start_step,
        )
        beat_duration = 60.0 / float(max(1, request.sequencer_config.timing.tempo_bpm))
        return (transport_steps / 8.0) * beat_duration

    @staticmethod
    def _offline_mixer_readme_lines(csd_file_name: str) -> list[str]:
        return [
            "Mixer settings are compiled as fixed coefficients; interactive mixer smoothing and meters are omitted.",
            "Musical controller automation, instance settings, routing and effect tails are preserved.",
            "Exported mixer coefficients cannot be adjusted through live mixer control channels.",
            "",
            "Csound logging is unchanged; inlet/outlet instance messages can still appear.",
            f"Optional quiet rendering: csound -m0 {csd_file_name}",
            "The -m0 option also suppresses warning-level messages.",
            "",
        ]

    @staticmethod
    def _build_readme(
        *,
        bundle_directory_name: str,
        csd_file_name: str,
        midi_file_name: str,
        output_wave_name: str,
    ) -> str:
        return "\n".join(
            [
                "Orchestron offline render export",
                "",
                "Contents:",
                f"- {csd_file_name}: compiled offline-render Csound document",
                f"- {midi_file_name}: multitrack arranger playback from beginning to arrangement end",
                "",
                "Render steps:",
                f"1. Extract the ZIP and change into the bundled '{bundle_directory_name}/' directory.",
                "2. Render with Csound using the bundled MIDI file.",
                "",
                "Exact command line:",
                f"csound -d -W -f -o {output_wave_name} -F {midi_file_name} {csd_file_name}",
                "",
                "Equivalent short form (uses the embedded CsOptions in the CSD):",
                f"csound {csd_file_name}",
                "",
                "The WAV is written as 32-bit float to preserve the same headroom as live browser-clock audio.",
                "Enabled MIDI Controller lane values are written at time 0 on their selected MIDI channels (all 16 by default).",
                "",
                *PerformanceExportService._offline_mixer_readme_lines(csd_file_name),
                "If you need a longer release tail, increase the final 'f 0 ...' duration line in the CSD.",
                "",
            ]
        )

    @staticmethod
    def _build_score_readme(
        *,
        bundle_directory_name: str,
        csd_file_name: str,
        output_wave_name: str,
        warnings: list[str],
    ) -> str:
        lines = [
            "Orchestron offline score render export",
            "",
            "Contents:",
            f"- {csd_file_name}: compiled offline-render Csound document with inline score events",
        ]
        if warnings:
            lines.append("- WARNINGS.txt: export-time approximations or skipped events")
        lines.extend(
            [
                "",
                "Render steps:",
                f"1. Extract the ZIP and change into the bundled '{bundle_directory_name}/' directory.",
                "2. Render with Csound using the inline score embedded in the CSD.",
                "Score comments mark master measures and their start times (MM:SS, elapsed from the export start).",
                "Each shared pattern lists its instrument or MIDI controller and a separate time range for each run of measures.",
                "",
                "Exact command line:",
                f"csound -d -W -f -o {output_wave_name} {csd_file_name}",
                "",
                "Equivalent short form (uses the embedded CsOptions in the CSD):",
                f"csound {csd_file_name}",
                "",
                "The WAV is written as 32-bit float to preserve the same headroom as live browser-clock audio.",
                "Enabled MIDI Controller lane values are written at time 0 on their selected MIDI channels (all 16 by default).",
                "",
                *PerformanceExportService._offline_mixer_readme_lines(csd_file_name),
                "If you need a longer release tail, increase the final 'f 0 ...' duration line in the CSD.",
                "",
            ]
        )
        if warnings:
            lines.extend(["Warnings:", *[f"- {warning}" for warning in warnings], ""])
        return "\n".join(lines)

    @staticmethod
    def _format_duration(value: float) -> str:
        return f"{max(0.01, value):.6f}".rstrip("0").rstrip(".")

    @staticmethod
    def _format_score_number(value: float) -> str:
        return f"{max(0.0, value):.6f}".rstrip("0").rstrip(".") or "0"

    @staticmethod
    def _sanitize_file_base_name(value: str) -> str:
        candidate = re.sub(r"[^A-Za-z0-9._-]+", "_", value.strip())
        candidate = candidate.strip("._-")
        return candidate or "performance"


_UDO_DECLARATION = re.compile(r"^opcode[ \t]+([A-Za-z_]\w*)[ \t]*,", re.MULTILINE)
_UDO_BLOCK = re.compile(_UDO_DECLARATION.pattern + r"[^\n]*\n.*?^endop[ \t]*$", re.MULTILINE | re.DOTALL)


class _AssetBundleIndex:
    def __init__(self, gen_asset_service: GenAssetService, directory: PurePosixPath, reserved_names: set[str], *, numeric=False) -> None:
        self._directory = directory
        self._used_names = {name.casefold() for name in reserved_names}
        self._gen_asset_service = gen_asset_service
        self.assets: list[BundledAsset] = []
        self._archive_path_by_source: dict[tuple[str, bool], BundledAsset] = {}
        self.numeric = numeric
        self.has_filecodes = False
        self._next_code = 1000

    def reserve_filecode(self):
        while f"soundin.{self._next_code}" in self._used_names:
            self._next_code += 1
        self._used_names.add(f"soundin.{self._next_code}")
        self.has_filecodes = True
        return self._next_code

    def add_stored_asset(self, stored_name: str, *, gen01=False) -> BundledAsset:
        source_path = self._gen_asset_service.resolve_audio_path(stored_name)
        if not source_path.exists():
            raise ValueError(f"Referenced audio asset '{stored_name}' does not exist on the backend.")
        if not source_path.is_file():
            raise ValueError(f"Referenced audio asset '{stored_name}' is not a file.")
        numeric = self.numeric and gen01
        source_key = (str(source_path.resolve()), numeric)
        existing = self._archive_path_by_source.get(source_key)
        if existing is not None:
            return existing
        archive_path = (str(self._directory / f"soundin.{self.reserve_filecode()}") if numeric
                        else self._reserve_path(stored_name))
        bundled = BundledAsset(source_path=source_path, archive_path=archive_path)
        self._archive_path_by_source[source_key] = bundled
        self.assets.append(bundled)
        return bundled

    def _reserve_path(self, name: str) -> str:
        suffix = PurePosixPath(name).suffix[:16]
        number = len(self.assets) + 1
        while name.casefold() in self._used_names:
            name = f"asset-{number}{suffix}"
            number += 1
        self._used_names.add(name.casefold())
        return str(self._directory / name)

    def extract_instrument_udos(self, orchestra: str, compiled_orchestra: str) -> tuple[str, dict[str, str]]:
        # SCORE may add its own opcodes while rewriting controller reads. Only
        # declarations from the instrument compiler belong in companion files.
        instrument_names = set(_UDO_DECLARATION.findall(compiled_orchestra))
        if not instrument_names:
            return orchestra, {}
        paths: dict[str, str] = {}
        definitions: dict[str, list[str]] = defaultdict(list)

        def include(match: re.Match[str]) -> str:
            name = match[1]
            if name not in instrument_names:
                return match[0]
            # A Csound opcode can have multiple overloads (e.g. fm_dx7).
            if match[0] not in definitions[name]:
                definitions[name].append(match[0])
            if name in paths:
                return ""
            paths[name] = self._reserve_path(f"{name}.udo")
            return f'#include "{paths[name]}"'

        rewritten = _UDO_BLOCK.sub(include, orchestra)
        return rewritten, {path: "\n\n".join(definitions[name]) + "\n" for name, path in paths.items()}
