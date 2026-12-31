from __future__ import annotations

import math
import re
from hashlib import sha256

from collections import defaultdict
from pathlib import PurePosixPath

from backend.app.services import compiler_singer as singer
from backend.app.models.opcode import PortSpec, SignalType
from backend.app.models.control_flow import BRANCH_OPCODES, CASE_RESULT
from backend.app.models.patch import (
    Connection,
    MAX_GEN_ARGUMENT_COUNT,
    GenNodeConfig,
    gen_number,
    NodeInstance,
    PatchDocument,
    validate_gen_node_layout_config,
)
from backend.app.services.compiler_common import (
    CompiledGraphContext,
    CompiledInstrumentLines,
    CompiledNode,
    DEFAULT_CSOUND_HARDWARE_BUFFER_SAMPLES,
    DEFAULT_CSOUND_SOFTWARE_BUFFER_SAMPLES,
    GEN_NODES_LAYOUT_KEY,
    MIDI_NOTE_READERS,
    OPTIONAL_OMIT_MARKER,
    CompilationError,
    PatchInstrumentTarget,
    SfloadGlobalRequest,
)
from backend.app.services.compiler_formula import (
    formula_target_key,
    lookup_input_formula_config,
    resolve_typed_input,
)
from backend.app.services.compiler_graph import find_port
from backend.app.models.dx7 import Dx7Banks
from backend.app.services.compiler_dx7 import DX7_LIVE_VOICES, can_retire_dx7_instrument, dx7_lifetime_lines, dx7_node_lines
from backend.app.services.compiler_fm6 import fm6_node_lines
from backend.app.services.gen_asset_service import GenAssetService
from backend.app.services.hrtf import HRTF_RATES, hrtf_files
from backend.app.services.adsyn_analysis import validate_adsyn_analysis
from backend.app.services.orc_metadata import format_orc_comment_value
from backend.app.services.compiler_legato import has_legato, midi_opcode, phrase_prefix
from backend.app.services.compiler_sample_player import has_sample_player, sample_node_lines, voice_prefix


CONST_S_VALUE_RE = re.compile(r"[a-z][a-z0-9_]{0,49}")
CONST_S_DEFAULT_VALUE = "string"
SCORE_CONTROLLER_ARRAY_NAME = "gk_vcs_score_cc"
SCORE_CONTROLLER_INSTRUMENT_REF = "9000"

class OrchestraEmitter:
    def __init__(self, gen_asset_service: GenAssetService | None = None) -> None:
        self._gen_asset_service = gen_asset_service

    def compile_instrument_lines(
        self,
        patch: PatchDocument,
        *,
        graph_context: CompiledGraphContext,
        instrument_number: int,
        instrument_name: str | None = None,
        global_scope_key: str,
        instance_id: str,
        sample_rate: int,
        hrtf_directory: PurePosixPath | None = None,
        packaged_asset_paths: frozenset[str] = frozenset(),
        performance_input_mode: str = "midi",
        score_midi_channel: int = 0,
        direct_output_ports: dict[str, tuple[str, str]] | None = None,
        performance_controllers: dict | None = None,
        live_controllers: bool = False,
        offline_live_controllers: frozenset[str] | set[str] = frozenset(),
        legato_identity: str | None = None,
        private_table_limit: int | None = None,
        sampler_mapped: bool = False,
        dx7_banks: Dx7Banks | None = None,
        dx7_rack_preview: bool = False,
        preallocate_dx7: bool = False,
        fm6_preview: dict | None = None,
    ) -> CompiledInstrumentLines:
        deferred_audio_outlet_inputs: list[str] = []
        deferred_audio_outlets: list[str] = []
        deferred_audio_declicks: list[str] = []
        diagnostics: list[str] = []
        warnings: list[str] = []
        ui_layout = patch.graph.ui_layout
        compiled_nodes = graph_context.compiled_nodes
        inbound_index = graph_context.inbound_index

        output_vars: dict[tuple[str, str], str] = {}
        output_signal_types: dict[tuple[str, str], SignalType] = {}
        rate_counters: dict[str, int] = defaultdict(int)
        instrument_lines: list[str] = []
        global_header_lines: list[str] = []
        sfload_global_requests: list[SfloadGlobalRequest] = []
        global_names: set[str] = set()
        sampler = has_sample_player(patch)
        dx7 = any(n.opcode == "fm_dx7" for n in patch.graph.nodes)
        dx7_pool = dx7 and any(n.opcode == "maxalloc" for n in patch.graph.nodes)
        dx7_retire = dx7 and can_retire_dx7_instrument(graph_context, ui_layout)
        dx7_outlets: dict[str, str] = {}
        dx7_limit = "0"
        if dx7_retire:
            instrument_lines.append("k_vcs_dx7_sounding = 0")
        if sampler:
            instrument_lines.extend(voice_prefix(sampler_mapped))
            if not sampler_mapped:
                warnings.append(f"Sample Player in '{patch.name}' has no mapped notes.")
        legato = has_legato(patch)
        legato_envelopes: list[tuple[list[str], dict[str, str]]] = []

        if legato:
            assert legato_identity is not None
            instrument_lines.extend(phrase_prefix(legato_identity))

        if performance_input_mode == "score" and score_midi_channel > 0 and not legato:
            instrument_lines.extend(
                [
                    "i_vcs_internal_score_note_p4 = p4",
                    "i_vcs_internal_score_velocity_p5 = p5",
                ]
            )

        for node_id, compiled in compiled_nodes.items():
            for output in compiled.spec.outputs:
                if ((live_controllers or node_id in offline_live_controllers) and compiled.spec.name == "perf_controller"
                        and (performance_controllers or {}).get(node_id, {}).get("update_mode") == "live"):
                    # Keep the saved iout socket stable; only this compilation's
                    # variable and formula references become K-rate.
                    output = output.model_copy(update={"signal_type": SignalType.CONTROL})
                if compiled.spec.name == "sfload":
                    output_vars[(node_id, output.id)] = self._allocate_global_var_name(global_scope_key, node_id, output, global_names)
                else:
                    output_vars[(node_id, output.id)] = self._allocate_var_name(rate_counters, node_id, output)
                output_signal_types[(node_id, output.id)] = output.signal_type

        audio_output_vars = {var for key, var in output_vars.items() if output_signal_types[key] == SignalType.AUDIO}
        prefix_lines = instrument_lines
        node_lines: dict[str, list[str]] = {}
        block_conditions: dict[str, str] = {}
        result_owners = {case.result_node_id: (block_id, block, case)
                         for block_id, block in patch.graph.control_flow.items() for case in block.cases}
        for node_id in graph_context.ordered_ids:
            instrument_lines = node_lines[node_id] = []
            compiled = compiled_nodes[node_id]
            env: dict[str, str] = {}
            input_is_audio: dict[str, bool] = {}

            for output in compiled.spec.outputs:
                env[output.id] = output_vars[(compiled.node.id, output.id)]

            if compiled.spec.name == "perf_controller":
                controller = (performance_controllers or {}).get(node_id)
                if controller is None:
                    raise CompilationError([f"Missing performance controller definition for {node_id}."])
                channel = self._format_csound_string(controller["channel"])
                if node_id in offline_live_controllers:
                    variable = "gk" + controller["channel"]
                    global_header_lines.append(f"{variable} init {controller['value']:.17g}")
                    output_vars[(node_id, "iout")] = variable
                    continue
                global_header_lines.append(f"chnset {controller['value']:.17g}, {channel}")
                instrument_lines.append(f"{env['iout']} chnget {channel}")
                continue

            result_owner = result_owners.get(node_id)
            if result_owner and result_owner[2].silence:
                block_id, block, _case = result_owner
                instrument_lines.extend(f"{output_vars[(block_id, channel)]} = 0" for channel in block.channels)
                continue

            for input_port in compiled.spec.inputs:
                inbound_connections = inbound_index.get((compiled.node.id, input_port.id), [])
                target_key = formula_target_key(compiled.node.id, input_port.id)
                has_input_formula = lookup_input_formula_config(ui_layout, target_key) is not None

                if inbound_connections:
                    if compiled.spec.name == "zfilter2" and input_port.id == "icoeffs":
                        if has_input_formula:
                            raise CompilationError(["zfilter2 coefficients use ordered connections, not a combine formula."])
                        env[input_port.id] = ", ".join(
                            output_vars[(link.from_node_id, link.from_port_id)] for link in inbound_connections
                        )
                        input_is_audio[input_port.id] = False
                        continue
                    if len(inbound_connections) == 1 and not has_input_formula:
                        source_connection = inbound_connections[0]
                        key = (source_connection.from_node_id, source_connection.from_port_id)
                        source_var = output_vars.get(key)
                        if not source_var:
                            raise CompilationError(
                                [
                                    "Internal compiler error: unresolved source variable "
                                    f"for {source_connection.from_node_id}.{source_connection.from_port_id}"
                                ]
                            )
                        env[input_port.id] = source_var
                        input_is_audio[input_port.id] = output_signal_types.get(key) == SignalType.AUDIO
                    else:
                        env[input_port.id], rate = resolve_typed_input(
                            ui_layout, compiled.node.id, input_port.id, inbound_connections, output_vars, output_signal_types
                        )
                        input_is_audio[input_port.id] = rate == SignalType.AUDIO
                    continue

                if has_input_formula:
                    env[input_port.id], _ = resolve_typed_input(
                        ui_layout, compiled.node.id, input_port.id, [], output_vars, output_signal_types
                    )
                    input_is_audio[input_port.id] = False
                    continue

                literal, found = self._resolve_literal_value(compiled.node, input_port)
                if found:
                    env[input_port.id] = literal
                    input_is_audio[input_port.id] = False
                    continue

                if input_port.required:
                    diagnostics.append(
                        f"Missing required input '{input_port.id}' on node '{compiled.node.id}' ({compiled.spec.name})."
                    )
                else:
                    env[input_port.id] = OPTIONAL_OMIT_MARKER

            if diagnostics:
                raise CompilationError(diagnostics)

            if compiled.spec.name in BRANCH_OPCODES:
                block = patch.graph.control_flow[node_id]
                block_conditions[node_id] = (
                    f"({env['lhs']}) {block.operator} ({env['rhs']})" if block.kind == "if" else env["selector"]
                )
                continue

            if compiled.spec.name == CASE_RESULT:
                block_id, block, _case = result_owners[node_id]
                instrument_lines.extend(f"{output_vars[(block_id, channel)]} = {env[channel]}" for channel in block.channels)
                continue

            if compiled.spec.name == "fm_dx7":
                instrument_lines.extend(dx7_node_lines(compiled.node, env, (fm6_preview or {}).get(node_id),
                                                       instance_id, global_header_lines, dx7_banks, performance_controllers, dx7_rack_preview))
                if dx7_retire:
                    instrument_lines.append(f"k_vcs_dx7_sounding += 1 - k_{env['aout']}_done")
                continue

            if compiled.spec.name == "fm6_voice":
                instrument_lines.extend(fm6_node_lines(compiled.node, env, (fm6_preview or {}).get(node_id),
                                                      instance_id, global_header_lines))
                continue

            if compiled.spec.name == "instance_noise":
                # One init-rate sequence per rack assignment and node. Two draws per
                # note keep its waveguide seed separate from its voice-local rnd31.
                digest = sha256(f"{len(instance_id)}:{instance_id}{node_id}".encode()).hexdigest()
                state = f"gi_vcs_rng_{digest[:24]}"
                initial = 1 + int(digest[:16], 16) % 999982
                global_header_lines.append(f"{state} init {initial}")
                # 15 is a primitive root modulo 999983. All integer products fit
                # exactly even in single precision and every seed is positive.
                advance = f"{state} = (15 * {state}) % 999983"
                instrument_lines.extend([self._node_comment(node_id, compiled.spec.name),
                    advance, f"{env['iseed']} = {state}", advance,
                    f"{env['aout']} rnd31 {env['amp']}, 0, {state}"])
                continue

            if compiled.spec.name == "singer":
                # Separate rack width from the graph input, including wired or automated width.
                width_id = next((k for k in performance_controllers or {}
                                 if k.startswith("__singer_width") and k not in compiled_nodes), None)
                if width_id:
                    width = performance_controllers[width_id]
                    if width_id in offline_live_controllers:
                        variable = "gk" + width["channel"]
                        global_header_lines.append(f"{variable} init {width['value']:.17g}")
                        instrument_lines.append(f"kvocRackWidth = {variable}")
                    else:
                        channel = self._format_csound_string(width["channel"])
                        global_header_lines.append(f"chnset {width['value']:.17g}, {channel}")
                        instrument_lines.append(f"kvocRackWidth chnget {channel}")
                    env["kwidth"] = f"({env['kwidth']}) * kvocRackWidth"
                instrument_lines.extend(singer.node_lines(env, live=live_controllers))
                continue

            if compiled.spec.name == "sample_player":
                instrument_lines.extend(sample_node_lines(env["aleft"], env["aright"], mapped=sampler_mapped))
                continue

            if compiled.spec.name == "outleta" or (compiled.spec.name == "outs" and (direct_output_ports is not None or legato or sampler or dx7_pool)):
                if compiled.spec.name == "outleta":
                    outlet_names = {"asignal": env["sname"]}
                elif direct_output_ports is not None:
                    left, right = direct_output_ports[compiled.node.id]
                    outlet_names = {"left": self._format_csound_string(left), "right": self._format_csound_string(right)}
                else:
                    outlet_names = {"left": "", "right": ""}
                deferred_audio_outlets.append(self._node_comment(compiled.node.id, compiled.spec.name))
                direct_signals = []
                for input_port in compiled.spec.inputs:
                    if input_port.id not in outlet_names:
                        continue
                    signal = env[input_port.id]
                    if signal not in audio_output_vars:
                        # Csound can reuse expression buffers across outleta calls,
                        # leaving later channels silent. Give each expression its
                        # own audio variable, including implicit sums and constants.
                        temporary = self._allocate_var_name(rate_counters, compiled.node.id, input_port)
                        deferred_audio_outlet_inputs.append(f"{temporary} = {signal}")
                        signal = temporary
                    if legato:
                        declicked = self._allocate_var_name(rate_counters, compiled.node.id, input_port)
                        deferred_audio_declicks.append(f"{declicked} vcs_legato_declick {signal}, k_vcs_legato_phrase")
                        signal = declicked
                    if sampler and sampler_mapped:
                        faded = self._allocate_var_name(rate_counters, compiled.node.id, input_port)
                        deferred_audio_declicks.append(f"{faded} = {signal} * a_vcs_sample_cancel_gain")
                        signal = faded
                    if dx7_pool:
                        dx7_outlets.setdefault(signal, f"a_vcs_dx7_out_{len(dx7_outlets)}")
                        signal = dx7_outlets[signal]
                    if not outlet_names[input_port.id]:
                        direct_signals.append(signal)
                    else:
                        deferred_audio_outlets.append(f"outleta {outlet_names[input_port.id]}, {signal}")
                if direct_signals:
                    deferred_audio_outlets.append("outs " + ", ".join(direct_signals))
                continue

            if compiled.spec.name == "GEN":
                rendered = self._render_gen_node(
                    compiled.node,
                    ui_layout,
                    env,
                    packaged_asset_paths=packaged_asset_paths,
                )
                instrument_lines.extend(
                    [self._node_comment(compiled.node.id, compiled.spec.name), *rendered.splitlines()]
                )
                continue

            if compiled.spec.name == "sfload":
                sfload_global_requests.append(
                    self._render_sfload_global_request(
                        compiled.node,
                        ui_layout,
                        env,
                        packaged_asset_paths=packaged_asset_paths,
                    )
                )
                continue

            if compiled.spec.name == "adsyn":
                filename = self._resolve_file_asset_filename(
                    ui_layout, compiled.node.id, compiled.node.params,
                    packaged_asset_paths=packaged_asset_paths, opcode="adsyn",
                )
                if filename is None:
                    raise CompilationError([f"adsyn node '{compiled.node.id}' requires an uploaded hetro analysis file."])
                instrument_lines.extend([
                    self._node_comment(compiled.node.id, "adsyn"),
                    f"{env['ares']} adsyn {env['kamod']}, {env['kfmod']}, {env['ksmod']}, "
                    f"{self._format_csound_string(filename)}",
                ])
                continue

            if compiled.spec.name == "maxalloc":
                icount_connections = inbound_index.get((compiled.node.id, "icount"), [])
                icount_formula_key = formula_target_key(compiled.node.id, "icount")
                if lookup_input_formula_config(ui_layout, icount_formula_key) is not None:
                    raise CompilationError(
                        [
                            f"maxalloc node '{compiled.node.id}' requires a literal icount value; "
                            "input formulas are not supported because maxalloc is emitted in the orchestra header."
                        ]
                    )

                icount = OPTIONAL_OMIT_MARKER
                if icount_connections:
                    if len(icount_connections) != 1:
                        raise CompilationError(
                            [f"maxalloc node '{compiled.node.id}' supports exactly one icount source connection."]
                        )

                    source_connection = icount_connections[0]
                    source_node = compiled_nodes.get(source_connection.from_node_id)
                    if (
                        not source_node
                        or source_node.spec.name != "const_i"
                        or source_connection.from_port_id != "iout"
                    ):
                        raise CompilationError(
                            [
                                f"maxalloc node '{compiled.node.id}' only accepts a direct const_i connection for icount; "
                                "other connected sources are instrument-local and cannot be used in orchestra header code."
                            ]
                        )
                    icount = self._format_literal(source_node.node.params.get("value", 0), SignalType.INIT)
                else:
                    icount_port = find_port(compiled.spec.inputs, "icount")
                    if not icount_port:
                        raise CompilationError(
                            [f"Internal compiler error: maxalloc node '{compiled.node.id}' is missing icount input spec."]
                        )

                    icount, found = self._resolve_literal_value(compiled.node, icount_port)
                    if not found or not icount or icount == OPTIONAL_OMIT_MARKER:
                        raise CompilationError([f"maxalloc node '{compiled.node.id}' requires icount."])

                if dx7_pool:
                    # Native maxalloc rejects the incoming event before it can claim a released slot.
                    dx7_limit = icount
                    continue
                instrument_ref = (
                    self._format_csound_string(instrument_name)
                    if instrument_name is not None
                    else str(instrument_number)
                )
                rendered = f"maxalloc {instrument_ref}, {icount}"
                global_header_lines.extend([self._node_comment(compiled.node.id, compiled.spec.name), rendered])
                continue

            if compiled.spec.name == "flanger" and "adel" in env:
                adel = env["adel"].strip()
                if (
                    adel
                    and adel != OPTIONAL_OMIT_MARKER
                    and not input_is_audio.get("adel", False)
                    and not re.fullmatch(r"a\s*\(.+\)", adel)
                ):
                    env["adel"] = f"a({adel})"

            if compiled.spec.name == "vdelayxs" and "adl" in env:
                adl = env["adl"].strip()
                if (
                    adl
                    and adl != OPTIONAL_OMIT_MARKER
                    and not input_is_audio.get("adl", False)
                    and not re.fullmatch(r"a\s*\(.+\)", adl)
                ):
                    env["adl"] = f"a({adl})"

            if compiled.spec.name == "platerev" and "aexcite2" in env:
                aexcite2 = env["aexcite2"].strip()
                if (
                    aexcite2
                    and aexcite2 != OPTIONAL_OMIT_MARKER
                    and not input_is_audio.get("aexcite2", False)
                    and not re.fullmatch(r"a\s*\(.+\)", aexcite2)
                    and not aexcite2.startswith("a_")
                ):
                    env["aexcite2"] = OPTIONAL_OMIT_MARKER

            # These overloads require audio operands even for literal values.
            # The samphold gate itself accepts any numeric rate.
            if compiled.spec.name in {"tanh", "limit", "min_a", "max_a", "delay1", "samphold_a", "hrtfmove2"}:
                for port in compiled.spec.inputs:
                    if port.signal_type != SignalType.AUDIO or port.id == "agate":
                        continue
                    value = env[port.id].strip()
                    if (
                        value
                        and value != OPTIONAL_OMIT_MARKER
                        and not input_is_audio.get(port.id, False)
                        and not re.fullmatch(r"a\s*\(.+\)", value)
                    ):
                        env[port.id] = f"a({value})"

            if compiled.spec.name == "hrtfmove2":
                if sample_rate not in HRTF_RATES:
                    warnings.append(
                        f"hrtfmove2 '{node_id}' requires 44.1 or 48 kHz. At {sample_rate} Hz "
                        "both outputs carry the mono input without spatial processing."
                    )
                    instrument_lines.extend([self._node_comment(node_id, "hrtfmove2"),
                                             f"{env['aleft']} = {env['asrc']}", f"{env['aright']} = {env['aleft']}"])
                    continue
                for key, path in zip(("ifilel", "ifiler"), hrtf_files(sample_rate), strict=True):
                    location = path if hrtf_directory is None else hrtf_directory / path.name
                    env[key] = self._format_literal(location.as_posix(), SignalType.STRING)
                env["kelev"] = f"limit({env['kelev']}, -40, 90)"

            if compiled.spec.name == "const_s":
                env["value"] = self._format_const_s_literal(
                    compiled.node.params.get("value", CONST_S_DEFAULT_VALUE),
                    compiled.node.id,
                )

            for param_key, param_value in compiled.node.params.items():
                if param_key in env:
                    continue
                env[param_key] = self._format_literal(param_value, SignalType.CONTROL)

            if (
                compiled.spec.name in {"madsr", "mxadsr"}
                and "ireltim" in env
                and "ireltim" not in compiled.node.params
                and "idrss" in compiled.node.params
            ):
                env["ireltim"] = self._format_literal(compiled.node.params["idrss"], SignalType.INIT)

            if compiled.spec.name in {"const_a", "const_i", "const_k"} and "value" not in env:
                env["value"] = "0"

            if legato:
                if compiled.spec.name == "madsr":
                    # Resolve default releases after all input expressions are known.
                    legato_envelopes.append((instrument_lines, env.copy()))
                    continue
                rendered = midi_opcode(compiled.spec.name, env, legato_identity, lambda: self._render_score_midi_opcode(
                    compiled, env, inbound_index=inbound_index, compiled_nodes=compiled_nodes,
                    score_midi_channel=score_midi_channel, warnings=warnings,
                ))
                if rendered is not None:
                    instrument_lines.extend([self._node_comment(compiled.node.id, compiled.spec.name), *rendered.splitlines()])
                    continue
                if compiled.spec.name == "midictrl" and performance_input_mode != "score":
                    from backend.app.services.compiler_legato import state_prefix
                    channel = f"i(gk_{state_prefix(legato_identity)}_channel)"
                    instrument_lines.append(f"{env['kval']} ctrl7 {channel}, {env['inum']}, {env['imin']}, {env['imax']}")
                    continue

            if sampler and performance_input_mode != "score" and compiled.spec.name == "midictrl":
                instrument_lines.append(f"{env['kval']} ctrl7 {score_midi_channel}, {env['inum']}, {env['imin']}, {env['imax']}")
                continue
            if performance_input_mode == "score" or sampler and compiled.spec.name in MIDI_NOTE_READERS:
                rendered_score_opcode = self._render_score_midi_opcode(
                    compiled,
                    env,
                    inbound_index=inbound_index,
                    compiled_nodes=compiled_nodes,
                    score_midi_channel=score_midi_channel,
                    warnings=warnings,
                )
                if rendered_score_opcode is not None:
                    instrument_lines.extend(
                        [
                            self._node_comment(compiled.node.id, compiled.spec.name),
                            *rendered_score_opcode.splitlines(),
                        ]
                    )
                    continue

            try:
                template = compiled.spec.template
                if compiled.spec.name.startswith("STK"):
                    # STK controls are independent number/value pairs. A default
                    # controller number must not send a value or leave a gap when
                    # that pair's optional value is unset.
                    for controller, value in zip(compiled.spec.inputs[2::2], compiled.spec.inputs[3::2]):
                        if env[value.id] == OPTIONAL_OMIT_MARKER:
                            template = template.replace(f", {{{controller.id}}}, {{{value.id}}}", "")
                if compiled.spec.name in {"cpstmid", "cpstuni", "cpstun"}:
                    rendered = self._render_tuning_table(template, env, live=compiled.spec.name == "cpstun")
                elif compiled.spec.name == "cpsxpch" and gen_number(env["iequal"], default=0) <= 0:
                    # A negative division count selects a multiplier table.
                    # Csound 6 indexes it using the signed fractional pitch.
                    out = env["icps"]
                    pitch, divisions = out + "_pitch", out + "_divisions"
                    rendered = "\n".join([
                        f"{pitch} = {env['ipch']}",
                        f"{divisions} = {env['iequal']}",
                        f"if {divisions} > 0 || ({divisions} < 0 && frac({pitch}) >= 0) then",
                        "  " + template.format(**dict(env, ipch=pitch, iequal=divisions)),
                        "else",
                        f"  {out} = 0",
                        "endif",
                    ])
                else:
                    rendered = template.format(**env)
            except KeyError as err:
                raise CompilationError([f"Template value missing for node '{compiled.node.id}': {err}"]) from err

            rendered = self._cleanup_optional_placeholders(rendered)
            if compiled.spec.name == "ftgenonce" and private_table_limit is not None:
                rendered += f"\nif {env['ift']} > {private_table_limit} then\n exitnow 1\nendif"
            if compiled.spec.name == "zfilter2":
                rendered = self._guard_zfilter2_coefficients(compiled.node.id, env, rendered)
            instrument_lines.extend([self._node_comment(compiled.node.id, compiled.spec.name), *rendered.splitlines()])

        for lines, env in legato_envelopes:
            # madsr without ireltim uses the longest release in the instrument.
            release_time = self._score_env_value(env, "ireltim", "-1")
            duration = f"(({release_time}) < 0 ? k_vcs_legato_release : ({release_time}))"
            lines.append(f"{env['kenv']} vcs_legato_adsr k_vcs_legato_gate, {env['iatt']}, "
                         f"{env['idec']}, {env['islev']}, {duration}, {self._score_env_value(env, 'idel', '0')}")
            lines.append(f"k_vcs_legato_current_release = max(k_vcs_legato_current_release, {env['irel']})")

        instrument_lines = list(prefix_lines)
        for node_id in graph_context.root_order or graph_context.ordered_ids:
            block = patch.graph.control_flow.get(node_id)
            if block is None:
                instrument_lines.extend(node_lines[node_id])
                continue
            instrument_lines.append(self._node_comment(node_id, compiled_nodes[node_id].spec.name))
            for index, case in enumerate(block.cases):
                if index == len(block.cases) - 1:
                    instrument_lines.append("else")
                else:
                    condition = block_conditions[node_id]
                    if block.kind == "switch":
                        condition = f"({condition}) == {case.value!r}"
                    instrument_lines.append(f"{'if' if index == 0 else 'elseif'} {condition} then")
                instrument_lines.append(f"  ; case:{format_orc_comment_value(case.id)} {format_orc_comment_value(case.name)}")
                # Result assignments are emitted last even when they have no incoming wires.
                order = graph_context.case_orders[(node_id, case.id)]
                for member_id in [*(item for item in order if item != case.result_node_id), case.result_node_id]:
                    instrument_lines.extend(f"  {line}" for line in node_lines[member_id])
            instrument_lines.append("endif")
        # Resolve all outlet expressions after branch results, before any outleta
        # consumes them. Interleaving assignments and outlets allows Csound to
        # reuse the first expression's buffer even with explicit variable names.
        instrument_lines.extend(deferred_audio_outlet_inputs)
        if legato:
            if legato_envelopes:
                instrument_lines.append("k_vcs_legato_release = k_vcs_legato_current_release")
            instrument_lines.append("rireturn")
        instrument_lines.extend(deferred_audio_declicks)
        if dx7 and preallocate_dx7:
            reference = self._format_csound_string(instrument_name) if instrument_name else str(instrument_number)
            reserve = str(DX7_LIVE_VOICES)
            if dx7_pool:
                reserve = f"({dx7_limit} > 0 ? min({reserve}, int({dx7_limit})) : {reserve})"
            global_header_lines.append(f"prealloc {reference}, {reserve}")
        if dx7_retire or dx7_pool:
            instrument_lines.extend(dx7_lifetime_lines(
                instrument_number, dx7_limit if dx7_pool else None, dx7_retire, dx7_outlets, global_header_lines,
            ))
        instrument_lines.extend(deferred_audio_outlets)
        return CompiledInstrumentLines(
            instrument_lines=instrument_lines,
            sfload_global_requests=sfload_global_requests,
            global_header_lines=global_header_lines,
            diagnostics=warnings,
        )

    def _render_score_midi_opcode(
        self,
        compiled: CompiledNode,
        env: dict[str, str],
        *,
        inbound_index: dict[tuple[str, str], list[Connection]],
        compiled_nodes: dict[str, CompiledNode],
        score_midi_channel: int,
        warnings: list[str],
    ) -> str | None:
        opcode = compiled.spec.name
        if opcode == "cpsmidi":
            return f"{env['kfreq']} = cpsmidinn(p4)"
        if opcode == "cpstmid":
            return self._render_tuning_table("{icps} cpstuni p4, {ifn}", env, live=False)
        if opcode in {"cpsmidib", "cpsmidib_i"}:
            # Score, sampler and legato voices have no native MIDI bend state.
            warnings.append(f"{opcode} node '{compiled.node.id}' uses the unbent note in this voice.")
            output = "kcps" if opcode == "cpsmidib" else "icps"
            return f"{env[output]} = cpsmidinn(p4)"
        if opcode == "notnum":
            return f"{env['inote']} = p4"
        if opcode == "midi_note":
            gain = self._score_env_value(env, "gain", "1")
            return "\n".join(
                [
                    f"{env['kfreq']} = cpsmidinn(p4)",
                    f"{env['kamp']} = ((p5 / 128) * ({gain}))",
                ]
            )
        if opcode == "ampmidi":
            iscal = self._score_env_value(env, "iscal", "1")
            ifn = env.get("ifn", OPTIONAL_OMIT_MARKER)
            if ifn and ifn != OPTIONAL_OMIT_MARKER:
                warnings.append(
                    "Score CSD export approximates ampmidi node "
                    f"'{compiled.node.id}' with a function table input; rendered velocity-table "
                    "mapping may differ from MIDI-file rendering."
                )
                return f"{env['iamp']} = (tablei(p5 / 128, {ifn}, 1) * ({iscal}))"
            return f"{env['iamp']} = ((p5 / 128) * ({iscal}))"
        if opcode == "initc7":
            channel = f"int(limit({env['ichan']}, 1, 16))"
            controller = f"int(limit({env['ictlno']}, 0, 127))"
            # Csound initc7 stores the normalized value * 127 + 0.5,
            # without integer truncation. Use init, not a k-rate assignment:
            # later score controller events must be able to replace this value.
            return (
                f"{SCORE_CONTROLLER_ARRAY_NAME}[({channel} - 1) * 128 + {controller}] "
                f"init (({env['ivalue']}) * 127 + 0.5)"
            )
        if opcode == "ctrl7":
            channel = f"int(limit({env['ichan']}, 1, 16))"
            controller = f"int(limit({env['ictlno']}, 0, 127))"
            value = f"({SCORE_CONTROLLER_ARRAY_NAME}[({channel} - 1) * 128 + {controller}] / 127)"
            def scaled(expression: str) -> str:
                return f"{env['kout']} = ({env['kmin']}) + {expression} * (({env['kmax']}) - ({env['kmin']}))"

            table = env.get("ifn", OPTIONAL_OMIT_MARKER)
            if table and table != OPTIONAL_OMIT_MARKER:
                # An i-rate branch skips table opcode initialization for ifn=0.
                # A ternary still initializes table(…, 0), deleting the instrument.
                return "\n".join([f"if ({table}) == 0 then", scaled(value), "else",
                                  scaled(f"table({value}, {table}, 1)"), "endif"])
            return scaled(value)
        if opcode == "midictrl":
            if score_midi_channel <= 0:
                raise CompilationError(
                    [
                        "Score CSD export cannot rewrite midictrl node "
                        f"'{compiled.node.id}' in an always-on or MIDI-unassigned instrument."
                    ]
                )
            controller = self._resolve_static_controller_number(
                compiled.node,
                inbound_index=inbound_index,
                compiled_nodes=compiled_nodes,
            )
            if controller is None:
                raise CompilationError(
                    [
                        f"Score CSD export requires a static controller number for midictrl node '{compiled.node.id}'. "
                        "Use a literal value or a direct const_i connection for the Controller input."
                    ]
                )
            index = self.score_controller_index(score_midi_channel, controller)
            imin = self._score_env_value(env, "imin", "0")
            imax = self._score_env_value(env, "imax", "127")
            return (
                f"{env['kval']} = ({imin}) + "
                f"(({SCORE_CONTROLLER_ARRAY_NAME}[{index}] / 127) * (({imax}) - ({imin})))"
            )
        return None

    @staticmethod
    def _score_env_value(env: dict[str, str], key: str, fallback: str) -> str:
        value = env.get(key)
        if not value or value == OPTIONAL_OMIT_MARKER:
            return fallback
        return value

    @staticmethod
    def _resolve_static_controller_number(
        node: NodeInstance,
        *,
        inbound_index: dict[tuple[str, str], list[Connection]],
        compiled_nodes: dict[str, CompiledNode],
    ) -> int | None:
        inbound_connections = inbound_index.get((node.id, "inum"), [])
        if inbound_connections:
            if len(inbound_connections) != 1:
                return None
            source_connection = inbound_connections[0]
            source_node = compiled_nodes.get(source_connection.from_node_id)
            if (
                source_node is None
                or source_node.spec.name != "const_i"
                or source_connection.from_port_id != "iout"
            ):
                return None
            return OrchestraEmitter._score_controller_number_from_value(
                source_node.node.params.get("value", 1)
            )
        return OrchestraEmitter._score_controller_number_from_value(node.params.get("inum", 1))

    @staticmethod
    def _score_controller_number_from_value(value: object) -> int | None:
        number = gen_number(value, default=None)
        if number is None:
            return None
        return max(0, min(127, int(round(number))))

    @staticmethod
    def score_controller_index(midi_channel: int, controller_number: int) -> int:
        channel = max(1, min(16, int(midi_channel)))
        controller = max(0, min(127, int(controller_number)))
        return ((channel - 1) * 128) + controller

    @staticmethod
    def score_controller_header_lines() -> list[str]:
        return [
            f"{SCORE_CONTROLLER_ARRAY_NAME}[] init 2048",
            f"instr {SCORE_CONTROLLER_INSTRUMENT_REF}",
            "  iindex = int(p4)",
            # External hosts may increase ksmps: retain at least one k-rate
            # pass, after startup initc7 assignments, for the controller write.
            "  p3 = max(p3, 1 / kr)",
            f"  {SCORE_CONTROLLER_ARRAY_NAME}[iindex] = p5",
            "endin",
        ]

    @staticmethod
    def score_controller_instrument_ref() -> str:
        return SCORE_CONTROLLER_INSTRUMENT_REF

    def _render_gen_node(
        self,
        node: NodeInstance,
        ui_layout: dict[str, object],
        env: dict[str, str],
        *,
        packaged_asset_paths: frozenset[str] = frozenset(),
    ) -> str:
        if "ift" not in env:
            raise CompilationError([f"GEN node '{node.id}' is missing output variable binding."])

        config = self._gen_node_config(node.id, ui_layout)

        routine_name = config.routine_name or None
        routine_number = config.routine_number
        is_gen01_routine = config.is_gen01_routine
        igen = routine_number if config.normalize else -routine_number
        generator = routine_name if routine_name is not None else igen
        effective_mode = "ftgen" if is_gen01_routine else config.mode

        args = self._flatten_gen_node_args(
            node_id=node.id,
            config=config,
            routine_number=1 if is_gen01_routine else 0 if routine_name is not None else routine_number,
            packaged_asset_paths=packaged_asset_paths,
        )
        if len(args) > MAX_GEN_ARGUMENT_COUNT:
            raise CompilationError(
                [f"GEN node '{node.id}' has too many arguments ({len(args)} > {MAX_GEN_ARGUMENT_COUNT})."]
            )
        prelude_lines: list[str] = []
        if is_gen01_routine and args and isinstance(args[0], str) and not args[0].startswith("expr:"):
            string_var = self._allocate_string_temp_name(node.id, "gen01_file")
            prelude_lines.append(f"{string_var} init {self._format_gen_argument(args[0])}")
            args = [f"expr:{string_var}", *args[1:]]
        rendered_args = ", ".join(self._format_gen_argument(value) for value in args)
        rendered_generator = self._format_gen_argument(generator)

        if effective_mode == "ftgenonce":
            line = f"{env['ift']} ftgenonce {config.table_number}, 0, {config.table_size}, {rendered_generator}"
        else:
            line = (
                f"{env['ift']} ftgen {config.table_number}, {self._format_gen_argument(config.start_time)}, "
                f"{config.table_size}, {rendered_generator}"
            )

        if rendered_args:
            line = f"{line}, {rendered_args}"
        if prelude_lines:
            return "\n".join([*prelude_lines, line])
        return line

    def _flatten_gen_node_args(
        self,
        *,
        node_id: str,
        config: GenNodeConfig,
        routine_number: int,
        packaged_asset_paths: frozenset[str] = frozenset(),
    ) -> list[str | int | float | bool]:
        if routine_number == 10:
            partials = config.harmonic_amplitudes
            if not partials:
                partials = config.partials
            return partials or [1]

        if routine_number == 11:
            return [config.gen11_harmonic_count, config.gen11_lowest_harmonic, config.gen11_multiplier]

        if routine_number == 2:
            values = config.value_list
            if not values:
                values = config.values
            return values or [1]

        if routine_number in (7, 8):
            points: list[str | int | float | bool] = [config.segment_start_value]
            for entry in config.segments:
                points.extend([entry.length, entry.value])
            if len(points) == 1:
                points.extend([max(1, config.table_size), 1])
            return points

        if routine_number == 17:
            points: list[str | int | float | bool] = []
            pair_rows = config.gen17_pairs or config.pairs
            for entry in pair_rows:
                points.extend([entry.x, entry.y])
            if not points:
                return [0, 0, max(1, config.table_size - 1), 1]
            return points

        if routine_number == 19:
            if config.gen19_partials is not None:
                return [
                    value
                    for partial in config.gen19_partials
                    for value in (partial.partial, partial.strength, partial.phase, partial.offset)
                ]
            # Older patches used the custom/raw editor for GEN19.
            if not config.raw_args and not config.raw_arg_tokens:
                return [1, 1, 0, 0]

        if routine_number == 20:
            fields = config.model_fields_set
            window_type = config.gen20_window_type if "gen20_window_type" in fields else config.window_type
            max_value = config.gen20_max if "gen20_max" in fields else config.max_value
            args: list[str | int | float | bool] = [window_type, max_value]
            if self._gen20_requires_opt(window_type):
                opt_value = config.gen20_opt if "gen20_opt" in fields else config.opt
                args.append(opt_value)
            return args

        if routine_number == 1:
            sample_asset = config.sample_asset
            sample_path: str | None = None
            sample_filecode: int | None = None
            if isinstance(sample_asset, dict):
                stored_name = sample_asset.get("stored_name")
                if isinstance(stored_name, str) and stored_name.strip():
                    normalized_stored_name = stored_name.strip()
                    if self._gen_asset_service is not None:
                        try:
                            sample_filecode = self._gen_asset_service.ensure_gen01_numeric_filecode_alias(
                                normalized_stored_name
                            )
                        except ValueError as err:
                            raise CompilationError([str(err)]) from err
                    else:
                        sample_path = self._resolve_gen_audio_asset_path(normalized_stored_name)
            raw_sample_path = config.sample_path
            if sample_path is None and isinstance(raw_sample_path, str) and raw_sample_path.strip():
                alias = re.fullmatch(r"(?:assets/)?soundin\.([0-9]{1,9})", raw_sample_path)
                if alias and raw_sample_path in packaged_asset_paths:
                    # Only the exporter's verified GEN01 entries are in the allowlist.
                    sample_filecode = int(alias[1])
                elif packaged_asset_paths:
                    sample_path = self._resolve_packaged_asset_path(
                        raw_sample_path.strip(), packaged_asset_paths,
                        node_id=node_id,
                        opcode="GEN01",
                    )
                else:
                    raise CompilationError(
                        [
                            f"GEN node '{node_id}' GEN01 uses samplePath. "
                            "Upload the audio file before compiling or starting a session."
                        ]
                    )
            if sample_path is None and sample_filecode is None:
                raise CompilationError([f"GEN node '{node_id}' GEN01 requires an uploaded audio asset."])

            return [
                sample_filecode if sample_filecode is not None else sample_path,
                config.sample_skip_time,
                config.sample_format,
                config.sample_channel,
            ]

        return self.gen_raw_arguments(config)

    @staticmethod
    def gen_raw_arguments(config: GenNodeConfig) -> list[str | int | float | bool]:
        return [OrchestraEmitter._gen_parse_raw_arg(value) for value in config.raw_args or config.raw_arg_tokens]

    def _resolve_gen_audio_asset_path(self, stored_name: str) -> str:
        if self._gen_asset_service is None:
            raise CompilationError(["GEN audio asset support is not configured on the backend."])
        try:
            path = self._gen_asset_service.resolve_audio_path(stored_name)
        except ValueError as err:
            raise CompilationError([str(err)]) from err
        if not path.exists():
            raise CompilationError([f"GEN audio asset '{stored_name}' does not exist on the backend."])
        return path.name

    def _render_sfload_global_request(
        self,
        node: NodeInstance,
        ui_layout: dict[str, object],
        env: dict[str, str],
        *,
        packaged_asset_paths: frozenset[str] = frozenset(),
    ) -> SfloadGlobalRequest:
        output_name = env.get("ifilhandle")
        if not output_name:
            raise CompilationError([f"sfload node '{node.id}' is missing output variable binding."])

        filename = self._resolve_file_asset_filename(
            ui_layout,
            node.id,
            legacy_params=node.params,
            packaged_asset_paths=packaged_asset_paths,
        )
        if filename is None:
            raise CompilationError([f"sfload node '{node.id}' requires an uploaded SF2 asset."])

        return SfloadGlobalRequest(node_id=node.id, var_name=output_name, filename=filename)

    @staticmethod
    def render_sfload_global_requests(requests: list[SfloadGlobalRequest]) -> list[str]:
        if not requests:
            return []

        lines: list[str] = []
        first_var_by_filename: dict[str, str] = {}
        for request in requests:
            existing_var = first_var_by_filename.get(request.filename)
            if existing_var is None:
                first_var_by_filename[request.filename] = request.var_name
                lines.extend(
                    [
                        OrchestraEmitter._node_comment(request.node_id, "sfload"),
                        f"{request.var_name} sfload {OrchestraEmitter._format_literal(request.filename, SignalType.STRING)}",
                    ]
                )
                continue

            if existing_var == request.var_name:
                continue

            lines.extend(
                [
                    OrchestraEmitter._node_comment(request.node_id, "sfload", suffix="(alias)"),
                    f"{request.var_name} init {existing_var}",
                ]
            )

        return lines

    @staticmethod
    def _node_comment(node_id: str, opcode: str, *, suffix: str | None = None) -> str:
        suffix_text = f" {suffix}" if suffix else ""
        return f"; node:{format_orc_comment_value(node_id)} opcode:{format_orc_comment_value(opcode)}{suffix_text}"

    @staticmethod
    def massign_lines(
        targets: list[PatchInstrumentTarget],
        instrument_names: list[str] | None = None,
    ) -> list[str]:
        if instrument_names is not None:
            lines = ["massign 0, 0"]
            for target, instrument_name in zip(targets, instrument_names, strict=True):
                if target.always_on or target.midi_channel <= 0:
                    continue
                lines.append(
                    f"massign {target.midi_channel}, {OrchestraEmitter._format_csound_string(instrument_name)}"
                )
            return lines

        if all(target.midi_channel > 0 for target in targets):
            lines = ["massign 0, 0"]
            for instrument_number, target in enumerate(targets, start=1):
                lines.append(f"massign {target.midi_channel}, {instrument_number}")
            return lines

        return [
            f"massign {target.midi_channel if target.midi_channel > 0 else 0}, {instrument_number}"
            for instrument_number, target in enumerate(targets, start=1)
        ]

    @staticmethod
    def _allocate_string_temp_name(node_id: str, suffix: str) -> str:
        safe_node = re.sub(r"[^A-Za-z0-9_]", "_", node_id)
        safe_suffix = re.sub(r"[^A-Za-z0-9_]", "_", suffix)
        return f"S_{safe_node}_{safe_suffix}"

    def _resolve_file_asset_filename(
        self,
        ui_layout: dict[str, object],
        node_id: str,
        legacy_params: dict[str, object] | None = None,
        *,
        packaged_asset_paths: frozenset[str] = frozenset(),
        opcode: str = "sfload",
    ) -> str | None:
        raw_nodes = ui_layout.get(f"{opcode}_nodes")
        raw_config = raw_nodes.get(node_id) if isinstance(raw_nodes, dict) else None
        if not isinstance(raw_config, dict):
            raw_config = {}
        asset_label = "hetro analysis" if opcode == "adsyn" else "SoundFont"

        sample_asset = raw_config.get("sampleAsset")
        if isinstance(sample_asset, dict):
            stored_name = sample_asset.get("stored_name")
            if isinstance(stored_name, str) and stored_name.strip():
                filename = self._resolve_gen_audio_asset_path(stored_name.strip())
                if opcode == "adsyn":
                    try:
                        validate_adsyn_analysis(self._gen_asset_service.resolve_audio_path(filename))
                    except (ValueError, OSError) as err:
                        raise CompilationError([f"adsyn node '{node_id}': {err}"]) from err
                return filename

        raw_sample_path = raw_config.get("samplePath")
        if isinstance(raw_sample_path, str) and raw_sample_path.strip():
            if packaged_asset_paths:
                return self._resolve_packaged_asset_path(
                    raw_sample_path.strip(), packaged_asset_paths,
                    node_id=node_id,
                    opcode=opcode,
                )
            raise CompilationError(
                [
                    f"{opcode} node '{node_id}' uses samplePath. "
                    f"Upload the {asset_label} file before compiling or starting a session."
                ]
            )

        if legacy_params is not None:
            raw_filename = legacy_params.get("filename", legacy_params.get("ifilcod"))
            if raw_filename is not None and str(raw_filename).strip():
                raise CompilationError(
                    [
                        f"{opcode} node '{node_id}' uses a raw filename parameter. "
                        f"Upload the {asset_label} file before compiling or starting a session."
                    ]
                )

        return None

    @staticmethod
    def _resolve_packaged_asset_path(raw_path: str, packaged_asset_paths: frozenset[str], *, node_id: str, opcode: str) -> str:
        normalized = raw_path.strip()
        path = PurePosixPath(normalized)
        if (
            normalized not in packaged_asset_paths
            or "\\" in normalized
            or path.is_absolute()
            or path.parent not in {PurePosixPath("."), PurePosixPath("assets")}
            or any(part in {"", ".", ".."} for part in path.parts)
            or not re.fullmatch(r"[A-Za-z0-9._-]{1,255}", path.name)
            or re.fullmatch(r"soundin\.\d+", path.name)
        ):
            raise CompilationError(
                [
                    f"{opcode} node '{node_id}' has an invalid packaged asset path. "
                    "Only relative paths to bundled assets are supported."
                ]
            )
        return "/".join(path.parts)

    @staticmethod
    def _lookup_gen_node_config(ui_layout: dict[str, object], node_id: str) -> dict[str, object]:
        raw_gen_nodes = ui_layout.get(GEN_NODES_LAYOUT_KEY)
        if not isinstance(raw_gen_nodes, dict):
            return {}
        raw_config = raw_gen_nodes.get(node_id)
        if not isinstance(raw_config, dict):
            return {}
        return raw_config

    def _gen_node_config(self, node_id: str, ui_layout: dict[str, object]) -> GenNodeConfig:
        raw_config = self._lookup_gen_node_config(ui_layout, node_id)
        try:
            return validate_gen_node_layout_config(raw_config)
        except ValueError as err:
            raise CompilationError([f"Invalid GEN node config for '{node_id}': {err}"]) from err

    @staticmethod
    def _gen_parse_raw_arg(value: object) -> str | int | float | bool:
        if isinstance(value, (bool, int, float)):
            return value
        if not isinstance(value, str):
            return str(value)

        token = value.strip()
        if token == "":
            return ""
        if token.startswith("expr:"):
            return token

        if (token.startswith('"') and token.endswith('"')) or (token.startswith("'") and token.endswith("'")):
            return token[1:-1]

        number = gen_number(token, default=None)
        if number is not None:
            return number

        return f"expr:{token}"

    @staticmethod
    def _gen20_requires_opt(window_type: int) -> bool:
        return window_type in {6, 7, 9}

    @staticmethod
    def _format_gen_argument(value: str | int | float | bool) -> str:
        if isinstance(value, bool):
            return "1" if value else "0"
        if isinstance(value, (int, float)):
            return str(value)
        if value.startswith("expr:"):
            expression = value[5:].strip()
            if not expression:
                raise CompilationError(["GEN raw argument expression is empty."])
            if not re.fullmatch(r"[-+*/(). 0-9a-zA-Z_]+", expression):
                raise CompilationError([f"Unsafe GEN raw expression '{expression}' blocked by compiler."])
            return expression

        escaped = value.replace("\\", "\\\\").replace('"', '\\"')
        return f'"{escaped}"'

    @staticmethod
    def _format_csound_string(value: str) -> str:
        escaped = value.replace("\\", "\\\\").replace('"', '\\"')
        return f'"{escaped}"'

    @staticmethod
    def _format_const_s_literal(value: object, node_id: str) -> str:
        if not isinstance(value, str) or not CONST_S_VALUE_RE.fullmatch(value):
            raise CompilationError(
                [
                    f"const_s node '{node_id}' value must match [a-z][a-z0-9_]{{0,49}} "
                    "using only lowercase letters, digits, and underscores."
                ]
            )
        return OrchestraEmitter._format_literal(value, SignalType.STRING)

    @staticmethod
    def _resolve_literal_value(node: NodeInstance, input_port: PortSpec) -> tuple[str, bool]:
        if node.opcode == "zfilter2" and input_port.id == "icoeffs":
            value = node.params.get(input_port.id, input_port.default)
            if value is None:
                return "", False
            tokens = str(value).split(",")
            if not 2 <= len(tokens) <= 100 or any(not token.strip() for token in tokens):
                raise CompilationError([f"zfilter2 node '{node.id}' requires 2 to 100 nonempty coefficients."])
            for token in tokens:
                depth = 0
                for char in token:
                    depth += (char == "(") - (char == ")")
                    if depth < 0:
                        break
                if depth != 0:
                    raise CompilationError([
                        f"zfilter2 node '{node.id}' requires balanced scalar coefficient expressions; "
                        "commas inside expressions are not supported."
                    ])
            # A coefficient list is the only numeric parameter that expands to
            # multiple arguments. Keep the normal scalar expression rules intact.
            return ", ".join(OrchestraEmitter._format_literal(token.strip(), SignalType.INIT) for token in tokens), True
        if input_port.id in node.params:
            return OrchestraEmitter._format_literal(node.params[input_port.id], input_port.signal_type), True
        if input_port.default is not None:
            return OrchestraEmitter._format_literal(input_port.default, input_port.signal_type), True
        return "", False

    @staticmethod
    def _render_tuning_table(template: str, env: dict[str, str], *, live: bool) -> str:
        # Csound 6 takes the note modulo the first entry and indexes past
        # the four header fields without checking the divisor or table size.
        out = env["kcps" if live else "icps"]
        port = "kfn" if live else "ifn"
        length, grades = out + "_length", out + "_grades"
        lookup = "tablekt" if live else "table"
        lines = []
        # Evaluate expressions once so the guard checks the exact table used.
        env = env.copy()
        for key in (port, "ktrig") if live else (port,):
            if not re.fullmatch(r"[a-zA-Z0-9_]+", env[key]):
                var = out + "_" + key
                lines.append(f"{var} = {env[key]}")
                env[key] = var
        if live:
            # A zero trigger must hold the last value even if kfn changes.
            lines.extend([f"{out} init 0", f"if ({env['ktrig']}) != 0 then"])
        body = [
            f"{out} = 0",
            f"{length} tableng {env[port]}",
            f"if {length} >= 5 then",
            f"  {grades} {lookup} 0, {env[port]}",
            f"  if {grades} >= 1 && {grades} <= {length} - 4 && {grades} == int({grades}) then",
            f"    {template.format(**env)}",
            "  endif",
            "endif",
        ]
        if live:
            lines.extend("  " + line for line in body)
            lines.append("endif")
        else:
            lines.extend(body)
        return "\n".join(lines)

    @staticmethod
    def _guard_zfilter2_coefficients(node_id: str, env: dict[str, str], rendered: str) -> str:
        count = len(env["icoeffs"].split(","))
        try:
            numerator, denominator = float(env["im"]), float(env["in"])
        except ValueError:
            # Connected init-rate sources and formulas are known only when a
            # voice starts. Never let an invalid count reach Csound's varargs.
            m, n = f"({env['im']})", f"({env['in']})"
            condition = (
                f"{m} >= 1 && {m} <= 51 && {m} == int({m}) && "
                f"{n} >= 1 && {n} <= 49 && {n} == int({n}) && {m} + {n} == {count}"
            )
            return "\n".join([
                f"if {condition} then", f"  {rendered}", "else",
                f"  {env['aout']} = 0",
                '  prints "zfilter2: invalid coefficient counts; voice stopped.\\n"',
                "  turnoff", "endif",
            ])
        if not (
            math.isfinite(numerator) and math.isfinite(denominator)
            and numerator.is_integer() and denominator.is_integer()
            # Csound 6.18 crashes with no poles and overruns an internal array
            # at 50 poles. Keep the catalog usable with supported Csound 6 hosts.
            and 1 <= numerator <= 51 and 1 <= denominator <= 49
            and numerator + denominator == count
        ):
            raise CompilationError([
                f"zfilter2 node '{node_id}' requires integer im (1..51) and in (1..49) "
                f"with im + in equal to the coefficient count ({count})."
            ])
        return rendered

    @staticmethod
    def _cleanup_optional_placeholders(rendered: str) -> str:
        cleaned_lines: list[str] = []
        for raw_line in rendered.splitlines():
            line = raw_line
            while True:
                trimmed = re.sub(rf"(?:,\s*{OPTIONAL_OMIT_MARKER}|\s+{OPTIONAL_OMIT_MARKER})\s*$", "", line)
                if trimmed == line:
                    break
                line = trimmed

            if OPTIONAL_OMIT_MARKER in line:
                raise CompilationError(
                    ["Unsupported optional argument placement in opcode template line: " f"'{raw_line}'"]
                )

            cleaned_lines.append(line)

        return "\n".join(cleaned_lines)

    @staticmethod
    def _format_literal(value: str | int | float | bool, signal_type: SignalType) -> str:
        if signal_type == SignalType.STRING:
            if isinstance(value, str):
                escaped = value.replace('"', '\\"')
                return f'"{escaped}"'
            raise CompilationError(["String signal inputs require string values."])

        if isinstance(value, bool):
            return "1" if value else "0"

        if isinstance(value, (int, float)):
            return str(value)

        if isinstance(value, str):
            if re.fullmatch(r"[-+*/(). 0-9a-zA-Z_]+", value):
                return value
            raise CompilationError([f"Unsafe expression '{value}' blocked by compiler."])

        raise CompilationError([f"Unsupported literal value '{value}'"])

    @staticmethod
    def _allocate_var_name(counters: dict[str, int], node_id: str, port: PortSpec) -> str:
        safe_node = re.sub(r"[^A-Za-z0-9_]", "_", node_id)
        safe_port = re.sub(r"[^A-Za-z0-9_]", "_", port.id)
        prefix = port.signal_type.value
        counters[prefix] += 1
        return f"{prefix}_{safe_node}_{safe_port}_{counters[prefix]}"

    @staticmethod
    def _allocate_global_var_name(scope_key: str, node_id: str, port: PortSpec, used: set[str]) -> str:
        safe_scope = re.sub(r"[^A-Za-z0-9_]", "_", scope_key)
        safe_node = re.sub(r"[^A-Za-z0-9_]", "_", node_id)
        safe_port = re.sub(r"[^A-Za-z0-9_]", "_", port.id)
        name = f"g{port.signal_type.value}_{safe_scope}_{safe_node}_{safe_port}"
        if name in used:
            # All base names end in the opcode port ID; the allocation index
            # also distinguishes three or more IDs with identical safe spelling.
            name = f"{name}_{len(used)}"
        used.add(name)
        return name


def wrap_csd(
    orc: str,
    midi_input: str,
    rtmidi_module: str,
    *,
    software_buffer: int = DEFAULT_CSOUND_SOFTWARE_BUFFER_SAMPLES,
    hardware_buffer: int = DEFAULT_CSOUND_HARDWARE_BUFFER_SAMPLES,
    runtime_platform: str,
) -> str:
    selected_rtmidi_module = rtmidi_module.strip().strip("'\"")
    if runtime_platform == "darwin":
        selected_rtmidi_module = "coremidi"

    options = [
        f"-d -n -M{midi_input} -+rtmidi={selected_rtmidi_module} "
        f"-b {software_buffer} -B{hardware_buffer}"
    ]

    return "\n".join(
        [
            "<CsoundSynthesizer>",
            "<CsOptions>",
            " ".join(options),
            "</CsOptions>",
            "<CsInstruments>",
            orc,
            "</CsInstruments>",
            "<CsScore>",
            "f 1 0 16384 10 1",
            "f 0 z",
            "</CsScore>",
            "</CsoundSynthesizer>",
        ]
    )
