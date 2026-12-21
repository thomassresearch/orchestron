"""Whole-instrument resource effects from structured inputs, never sliced CSD.

Voice state stays inside its instrument; only engine-wide state constrains owners.
Unknown native effects and unbounded allocations retain the single fallback.
"""
from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass, replace
import hashlib
import json
import math
from pathlib import Path
import re

from backend.app.models.opcode import SignalType
from backend.app.models.patch import GenNodeConfig, gen_number, validate_gen_node_layout_config
from backend.app.models.render_plan import (
    DX7_VOICE_RESERVE, RenderCoLocation, RenderHelper, RenderPlanDiagnostic, RenderResourceAccess,
)
from backend.app.services.compiler_common import CompilationError, MIDI_NOTE_READERS
from backend.app.services.compiler_formula import lookup_input_formula_config, resolve_input_expression
from backend.app.models.dx7 import DX7_PREVIEW_KEYS
from backend.app.services.compiler_fm6 import preview_channel
from backend.app.services.compiler_dx7 import DX7_LIVE_VOICES
from backend.app.services.compiler_graph import compile_graph_context
from backend.app.services.compiler_render_costs import dx7_startup_work, estimate_patch_work
from backend.app.services.compiler_soundfont import local_soundfont_handle, managed_bank
from backend.app.services.compiler_legato import has_legato, validate_legato
from backend.app.services.hrtf import HRTF_FILE_BYTES
from backend.app.services.compiler_orchestra import OrchestraEmitter
from backend.app.services.performance_controller_service import controller_bindings
from backend.app.services.compiler_private_tables import AUTO_TABLE_BASE, TABLE_CACHE_ENTRIES, input_bounds, private_table_size

CAPABILITY_VERSION = "whole-instrument-resources-v8"

# Semantic identities bind the resource rules to shipped compiler definitions.
# Ordinary filters, arithmetic, envelopes and internal branches remain intact.
# This is compiler maintenance metadata, never a user/performance allowlist.
AUDITED_OPCODE_HASHES = json.loads((Path(__file__).resolve().parents[1] / "data" / "render_resource_semantics.json").read_text())

# Include process-global random state as well as Csound's shared stream.
# STK Saxofony's Noise constructor seeds the C random generator at note init.
# Keep consumers together so splitting does not duplicate/correlate that stream.
RANDOM_STATE_USERS = frozenset({"STKSaxofony", "jitter", "random", "randomh", "randomi", "noise", "pinker", "pinkish",
    "sekere", "sleighbells", "dripwater", "grain", "grain2", "granule", "vibr", "vibrato",
    "swept_gate", "pluck", "marimba", "wgclar", "wgflute", "wgbow", "wgbowedbar", "prepiano"})
TABLE_PORTS = frozenset({"ifn", "ifn1", "ifn2", "ifn3", "ifn4", "ifna", "ifnb", "ifnenv",
    "ivfn", "ivibfn", "igfn", "iwfn", "kfn", "iafn", "ioctfn", "imp", "irattles", "irubbers"})
MIDI_READERS = MIDI_NOTE_READERS | {"midi_legato", "ctrl7", "midictrl"}
PURE_EXPRESSION_NAMES = frozenset({"sr", "kr", "ksmps", "nchnls", "0dbfs", "A4", "i", "k", "a",
    "abs", "ceil", "floor", "int", "frac", "round", "sqrt", "exp", "log", "log10", "log2",
    "sin", "cos", "tan", "sinh", "cosh", "tanh", "sininv", "cosinv", "taninv", "ampdb", "ampdbfs",
    "dbamp", "dbfsamp", "cpsmidinn", "cpsoct", "cpspch", "octcps", "octpch", "pchcps", "pchoct"})


def expression_names(value):
    """Numeric literals also accept Csound scalar expressions, unlike formula bindings."""
    tokens = re.findall(r"0dbfs|[A-Za-z_][A-Za-z_0-9]*|(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?", value)
    return {token for token in tokens if token == "0dbfs" or token[0].isalpha() or token[0] == "_"}


def stable_hash(value) -> str:
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()).hexdigest()


def opcode_semantic_hash(spec) -> str:
    return stable_hash(spec.model_dump(mode="json", include={"name", "inputs", "outputs", "template"}))


def _has_local_generator_state(config: GenNodeConfig) -> bool:
    if not config.routine_name:
        return (config.routine_number in {2, 5, 7, 9, 10, 11, 16, 17, 19, 20}
                and not config.raw_args and not config.raw_args_text)
    if config.routine_name != "padsynth" or config.table_number <= 0:
        return False
    # Csound padsynth_gen.cpp uses a local random engine and an in-place FFT.
    # Six parameters precede the partial amplitudes. Expressions could read
    # arbitrary engine state, so inspect the same literals the emitter uses.
    args = OrchestraEmitter.gen_raw_arguments(config)
    return len(args) >= 7 and all(
        type(value) is int or (isinstance(value, float) and math.isfinite(value)) for value in args
    )


def _node_layout(layout, key, node_id):
    nodes = layout.get(key)
    config = nodes.get(node_id) if isinstance(nodes, dict) else None
    return config if isinstance(config, dict) else {}


def _table_producers(context, layout, identity):
    """Resolve handles before visiting readers, independent of editor node order."""
    def audited(spec):
        return AUDITED_OPCODE_HASHES.get(spec.name) == opcode_semantic_hash(spec)

    configs, private = {}, {}
    for compiled in context.compiled_nodes.values():
        node = compiled.node
        if compiled.spec.name == "GEN":
            try:
                configs[node.id] = validate_gen_node_layout_config(_node_layout(layout, "gen_nodes", node.id))
            except ValueError as exc:
                raise CompilationError([f"Invalid GEN node config for '{node.id}': {exc}"]) from exc
        size = private_table_size(compiled, context, layout, audited, gen_config=configs.get(node.id))
        if size is not None:
            prefix = "private-gen" if node.id in configs else "private-table"
            private[node.id] = (f"{prefix}:{identity}:{node.id}", size)
    return configs, private


@dataclass(frozen=True, slots=True)
class RenderResourceAnalysis:
    accesses: tuple[RenderResourceAccess, ...]
    colocations: tuple[RenderCoLocation, ...]
    helpers: tuple[RenderHelper, ...]
    blockers: tuple[RenderPlanDiagnostic, ...]
    opcode_hashes: tuple[tuple[str, str], ...]
    patch_work: tuple[tuple[str, int], ...]


def _static_input(node, port, context, layout, *, init_bindings=None):
    if lookup_input_formula_config(layout, f"{node.id}::{port.id}") is not None:
        return None, False
    links = context.inbound_index.get((node.id, port.id), [])
    if links:
        if len(links) != 1 or links[0].from_port_id != "iout":
            return None, False
        source = context.compiled_nodes[links[0].from_node_id].node
        if source.opcode == "const_i":
            return source.params.get("value", 0), True
        if init_bindings and source.opcode == "perf_controller":
            binding = init_bindings[source.id]
            if binding["controller_type"] == "integer" and binding["update_mode"] == "init":
                return binding["value"], True
        return None, False
    return node.params.get(port.id, port.default), True


def _midi_selector(compiled, port_id, context, layout, minimum, maximum, bindings=None):
    port = next(p for p in compiled.spec.inputs if p.id == port_id)
    value, static = _static_input(compiled.node, port, context, layout, init_bindings=bindings)
    if static:
        if isinstance(value, str) and re.fullmatch(r"[0-9]+(?:\.0+)?", value.strip()):
            value = float(value)
        if isinstance(value, (int, float)) and minimum <= value <= maximum and value == int(value):
            return int(value)
    # Formulas and runtime controls may change independently of this start.
    # Keep the other selector precise even when this one is unknown.
    return None


def _cc_address(compiled, target, context, layout, controllers=None):
    if compiled.spec.name == "midictrl":
        # The note supplies the channel. Continuous and omni assignments have
        # no single proven note channel.
        channel = target.midi_channel if not target.always_on and target.midi_channel else None
        return channel, _midi_selector(compiled, "inum", context, layout, 0, 127)
    # Only continuous ctrl7 latches its selectors at startup. A later note
    # or initc7 writer may observe values changed after planning.
    bindings = controllers if target.always_on and compiled.spec.name == "ctrl7" else None
    return (_midi_selector(compiled, "ichan", context, layout, 1, 16, bindings),
            _midi_selector(compiled, "ictlno", context, layout, 0, 127, bindings))


def _midi_colocations(writers, readers):
    # Only a native write makes CC state local to a Csound process. Readers
    # without a matching writer independently receive the ordered MIDI stream.
    constraints = set()
    for (channel, cc), stages in writers.items():
        owners = stages.copy()
        for addresses in (writers, readers):
            for (other_channel, other_cc), users in addresses.items():
                if channel is not None and other_channel is not None and channel != other_channel:
                    continue
                if cc is None or other_cc is None or cc == other_cc:
                    owners.update(users)
        if len(owners) > 1:
            constraints.add(tuple(sorted(owners)))
    return [RenderCoLocation(stages, "midi_controller_initialization") for stages in sorted(constraints)]


def analyze_render_resources(targets, opcode_service, *, ksmps=None, gen_asset_service=None) -> RenderResourceAnalysis:
    soundfonts = {}
    accesses, colocations, helpers, blockers = [], [], [], []
    hashes, legato_stages = {}, []
    patch_work = []
    cc_writers, cc_readers = defaultdict(set), defaultdict(set)
    table_users = defaultdict(set)
    table_writers = set()
    table_resources = []
    private_allocations = []
    fixed_allocations = []
    for index, target in enumerate(targets, 1):
        identity = target.assignment_id or f"instrument-{index}"
        stage, patch = "patch:" + identity, target.patch
        first_resource = len(accesses)
        node_weights = {}
        register_dx7_preview = target.dx7_rack_preview
        validate_legato(patch)
        if has_legato(patch) and target.always_on:
            raise CompilationError(["midi_legato cannot be assigned as a continuous instrument."])
        context = compile_graph_context(patch.graph, opcode_service)
        controllers = controller_bindings(target, identity, opcode_service)
        layout = patch.graph.ui_layout
        gen_configs, private_tables = _table_producers(context, layout, identity)
        variables = {(node.node.id, port.id): f"v_{n}_{p}"
                     for n, node in enumerate(context.compiled_nodes.values()) for p, port in enumerate(node.spec.outputs)}

        def block(code, node, detail):
            blockers.append(RenderPlanDiagnostic(code, f"{identity}/{node.id}: {detail}", (stage,)))

        def resource(key, node, scope, access, memory_bytes=0):
            accesses.append(RenderResourceAccess(key, stage, node.id, scope, access, memory_bytes))

        def table(key, node, access, memory_bytes=0):
            table_resources.append(len(accesses))
            resource(key, node, "performance", access, memory_bytes)
            table_users[key].add(stage)
            if access != "read":
                table_writers.add(key)

        def inspect_expression(node, value):
            if not isinstance(value, str):
                return
            identifiers = expression_names(value)
            if target.samples and identifiers & {"p1", "p7"}:
                block("sample_local_score_reference", node,
                      "The expression reads the sampler's native instrument number or table index.")
            if identifiers & {"rnd", "birnd"}:
                resource("engine:random", node, "performance", "read_write")
            unknown = {n for n in identifiers - PURE_EXPRESSION_NAMES - {"rnd", "birnd"}
                       if not re.fullmatch(r"p\d+", n)}
            if unknown:
                resource("expression:" + identity + ":" + node.id, node, "unknown", "read_write")
                block("expression_state_unknown", node, "Scalar expression uses unmodeled native state: " + ", ".join(sorted(unknown)))

        for compiled in context.compiled_nodes.values():
            node, spec = compiled.node, compiled.spec
            name = spec.name
            hashes[name] = opcode_semantic_hash(spec)
            # Constants have no input port; madsr retains an old release alias.
            if name in {"const_a", "const_i", "const_k"}:
                inspect_expression(node, node.params.get("value", 0))
            if name == "madsr" and "idrss" in node.params:
                inspect_expression(node, node.params["idrss"])
            for port in spec.inputs:
                value, static = _static_input(node, port, context, layout)
                if static and port.signal_type != SignalType.STRING:
                    inspect_expression(node, value)
                if lookup_input_formula_config(layout, f"{node.id}::{port.id}") is not None:
                    # Validate the pure expression grammar even when the value is dynamic.
                    resolve_input_expression(layout, node.id, port.id,
                        context.inbound_index.get((node.id, port.id), []), variables)
                # Negative window types and cpsxpch divisions select a table.
                if (name, port.id) in {("pvsanal", "iwintype"), ("pvsosc", "iwintype"), ("cpsxpch", "iequal")}:
                    number = gen_number(value, default=None) if static else None
                    if number is None:
                        table("tables:*", node, "read")
                    elif number < 0:
                        table(f"table:{int(-number)}", node, "read")
                if port.id in TABLE_PORTS and name != "GEN":
                    links = context.inbound_index.get((node.id, port.id), [])
                    if len(links) == 1 and links[0].from_node_id in private_tables:
                        resource(private_tables[links[0].from_node_id][0], node, "instance", "read")
                        continue
                    value, static = _static_input(node, port, context, layout)
                    if static and value in (None, 0, -1):
                        # Zero denotes an opcode-owned/default table; -1 is the
                        # immutable native sine table, not a shared mutable ID.
                        continue
                    numbered = (static and isinstance(value, (int, float)) and not isinstance(value, bool)
                                and math.isfinite(value) and value > 0 and value == int(value))
                    key = f"table:{int(value)}" if numbered else "tables:*"
                    table(key, node, "read")
            if node.id in private_tables:
                key, size = private_tables[node.id]
                if name == "GEN":
                    # The layout emits one constant argument tuple, even across retriggers.
                    fixed_allocations.append(len(accesses))
                    resource(key, node, "instance", "read_write", (size + 1) * 8 + 4096)
                else:
                    private_allocations.append((len(accesses), size))
                    resource(key, node, "instance", "read_write")
            elif name == "ftgenonce":
                block("ftgenonce_ownership_unknown", node, "Table size, generator or private read-only handle ownership is not proven.")
            elif name == "GEN":
                config = gen_configs[node.id]
                key = f"table:{config.table_number}" if config.table_number > 0 else "tables:*"
                table(key, node, "read_write")
                resource("allocation:gen:" + identity + ":" + node.id, node, "instance", "read_write", (config.table_size + 1) * 8)
                # Numbered definitions can be replaced at note initialization;
                # all readers/writers stay with the defining instrument. Auto
                # allocation changes table IDs, so it joins the table domain.
                if config.table_number == 0 and config.mode != "ftgenonce":
                    block("unbounded_table_allocation", node, "Per-note automatic ftgen has no bounded lifetime; retain single rendering.")
                if config.is_gen01_routine or config.table_size <= 0:
                    block("asset_memory_unknown", node, "Sample-backed table allocation needs a bounded native memory estimate.")
                elif not _has_local_generator_state(config):
                    block("table_generator_state_unknown", node, "This table generator may read additional engine state.")
            elif name in {"sfplay3", "adsyn"} or (name == "sfload" and gen_asset_service is None):
                config = _node_layout(layout, f"{name}_nodes", node.id)
                resource("asset:" + name + ":" + stable_hash(config), node, "unknown", "read_write")
                block("asset_state_unqualified", node, "Asset identity, native handles and replicated memory require qualification.")
            elif name in {"CaseResult", "If", "Switch"}:
                pass  # Compiler-generated branch result; no Csound state.
            elif name not in AUDITED_OPCODE_HASHES:
                resource("unknown:" + name, node, "unknown", "read_write")
                block("opcode_unclassified", node, f"Engine resource semantics for '{name}' are not described.")
            elif hashes[name] != AUDITED_OPCODE_HASHES[name]:
                resource("unknown:" + name, node, "unknown", "read_write")
                block("opcode_definition_changed", node, f"Opcode '{name}' differs from the audited semantic definition.")
            elif name == "sfload":
                asset = _node_layout(layout, "sfload_nodes", node.id).get("sampleAsset")
                bank = managed_bank(asset, gen_asset_service, soundfonts)
                if bank is None:
                    block("asset_state_unqualified", node, "Cannot bound the managed SoundFont allocation.")
                else:
                    key, memory_bytes = bank
                    resource(key, node, "replicated", "read", memory_bytes)
            elif name == "sfinstr3":
                if not local_soundfont_handle(node, context, layout, variables):
                    block("soundfont_handle_unknown", node, "A direct local sfload handle is required.")
                resource("voice:" + identity + ":" + node.id, node, "voice", "read_write")
            elif name == "hrtfmove2":
                # Each engine caches one immutable pair. STFT history stays in each voice.
                resource("hrtf:kemar", node, "replicated", "read", 2 * HRTF_FILE_BYTES)
                resource("voice:" + identity + ":" + node.id, node, "voice", "read_write")
            elif name == "granular_clouds":
                # 10.5 seconds of stereo doubles at 48 kHz plus reverb and voice state.
                resource("clouds:" + identity + ":" + node.id, node, "instance", "read_write", 10 * 1024**2)
                resource("channel:vcs_cloud_bpm", node, "host", "read")
            elif name == "singer":
                # Four stereo readers, envelope, two live smoothers and event dispatch.
                resource("singer:" + identity, node, "instance", "read_write", 8 * 4096 * 8)
                node_weights[node.id] = 16
            elif name == "sample_player":
                resource("sample-voices:" + identity, node, "instance", "read_write")
                for sample in {item.sha256: item for item in target.samples.values()}.values():
                    resource("sample-table:" + sample.sha256, node, "replicated", "read",
                             (sample.frame_count + 2) * sample.channels * 8)
            elif name == "fm_dx7":
                node_weights[node.id] = dx7_startup_work(node, target, controllers)
                if register_dx7_preview:
                    for key in (*DX7_PREVIEW_KEYS, "dx7_active"):
                        resource("channel:" + preview_channel(identity, "", key), node, "host", "read")
                    register_dx7_preview = False
                # The live UDO pool is shared within one Csound process. Admission
                # deduplicates matching resource keys per partition. Allow for
                # native instance data and audio-rate buffers (see tools/dx7).
                block_size = ksmps if ksmps is not None else patch.graph.engine_config.ksmps
                reserve_bytes = DX7_LIVE_VOICES * (8 * 1024**2 + block_size * 16 * 1024)
                resource(DX7_VOICE_RESERVE, node, "voice", "read_write", reserve_bytes)
                for controller in controllers.values():
                    if controller.get("dx7_role"):
                        resource("channel:" + controller["channel"], node, "host", "read")
                for bank in target.dx7_banks.values():
                    resource("dx7-bank:" + bank.digest, node, "replicated", "read", 32 * 145 * 8 * 2)
            elif name == "perf_controller":
                resource("channel:" + controllers[node.id]["channel"], node, "host", "read")
            elif name == "maxalloc":
                resource("allocation:" + identity, node, "instance", "read_write")
                helpers.append(RenderHelper("maxalloc:" + identity + ":" + node.id, (stage,)))
            elif name == "initc7":
                channel, cc = _cc_address(compiled, target, context, layout)
                cc_writers[channel, cc].add(stage)
                resource(f"midi:cc:{channel or '*'}:{cc if cc is not None else '*'}", node, "performance", "write")
            elif name in MIDI_READERS:
                resource("midi:ordered-stream", node, "host", "subscribe")
                if name in {"ctrl7", "midictrl"}:
                    cc_readers[_cc_address(compiled, target, context, layout, controllers)].add(stage)
                if name == "midi_legato":
                    legato_stages.append(stage)
                    resource("legato:" + identity, node, "instance", "read_write")
            elif name not in {"outs", "inleta", "outleta", "const_a", "const_i", "const_k", "const_s"}:
                resource("voice:" + identity + ":" + node.id, node, "voice", "read_write")

            for key in target.fm6_preview.get(node.id, ()):
                resource("channel:" + preview_channel(identity, node.id, key), node, "host", "read")

            if name == "instance_noise":
                resource("note-random:" + identity, node, "instance", "read_write")
            elif name == "waveguide_string":
                seed = input_bounds(node, next(p for p in spec.inputs if p.id == "iseed"), context, layout)
                if seed is None or seed[0] < 1:
                    resource("engine:random", node, "performance", "read_write")
            elif name in RANDOM_STATE_USERS:
                resource("engine:random", node, "performance", "read_write")
            if name == "grain3":
                seed = input_bounds(node, next(p for p in spec.inputs if p.id == "iseed"), context, layout)
                if seed is None or not (1 <= seed[0] <= seed[1] <= 2147483646):
                    block("grain3_seed_unproven", node, "A positive bounded seed is required; clock-seeded grain3 cannot preserve parallel parity.")

        # A partition may renumber local banks. No other input may observe
        # the numeric handle, including a formula on an unrelated port.
        for link in patch.graph.connections:
            source = context.compiled_nodes[link.from_node_id]
            if source.spec.name == "sfload" and (
                link.to_port_id != "ifilhandle" or context.compiled_nodes[link.to_node_id].spec.name != "sfinstr3"
            ):
                block("soundfont_handle_escape", source.node, "A SoundFont handle escapes local playback.")

        patch_work.append((stage, estimate_patch_work(patch.graph, accesses[first_resource:], node_weights=node_weights)))

    if legato_stages:
        # The current compiler has ONE shared panic listener. Keep all consumers
        # together until T04 proves an equivalent per-owner helper lowering.
        stages = tuple(sorted(legato_stages))
        colocations.append(RenderCoLocation(stages, "shared_legato_panic_listener"))
        helpers.append(RenderHelper("legato:panic", stages, "1"))
        for number, stage in enumerate(legato_stages, 2):
            helpers.append(RenderHelper("legato:collector:" + stage[6:], (stage,), str(number)))
    colocations.extend(_midi_colocations(cc_writers, cc_readers))
    # A numeric reader or writer elsewhere can observe even a locally wired
    # automatic ID. Retain the original shared domain in that case.
    alias_possible = bool(set(table_users) - {"table:1"} or table_writers)
    if alias_possible:
        for index in fixed_allocations:
            allocation = accesses[index]
            table_users["tables:*"].add(allocation.stage)
            accesses.append(replace(allocation, resource="tables:*", scope="performance", memory_bytes=0))
    # The canonical score initializes table 1 in every program. Read-only users
    # can replicate it. A writer (or dynamic reference) restores shared ownership.
    wildcard = "tables:*" in table_users
    # A dynamic or high numbered user table can alias Csound's automatic sample tables.
    if any(t.samples for t in targets) and (wildcard or any(
        key.startswith("table:") and int(key[6:]) > AUTO_TABLE_BASE for key in table_users
    )):
        blockers.append(RenderPlanDiagnostic("sample_table_alias_unknown",
                                             "A user table reference may address an automatic sample table."))
    if private_allocations:
        # Numeric/dynamic references could observe auto IDs or mutate a cached table.
        if alias_possible:
            blockers.append(RenderPlanDiagnostic("private_table_alias_unknown", "Automatic private tables coexist with unresolved or mutable table references."))
        largest = max(size for _, size in private_allocations)
        entry_bytes = (largest + 1) * 8 + 4096
        for index, _ in private_allocations:
            # A program-wide auto-ID guard permits pooled cache entries of any size.
            accesses[index] = replace(accesses[index], memory_bytes=(TABLE_CACHE_ENTRIES + 1) * entry_bytes)
        # A variable cache can occupy a fixed GEN's ID allowance before its first note.
        for index in fixed_allocations:
            accesses[index] = replace(accesses[index], memory_bytes=accesses[index].memory_bytes + entry_bytes)
    if not wildcard and "table:1" not in table_writers:
        for index in table_resources:
            access = accesses[index]
            if access.resource == "table:1":
                accesses[index] = replace(access, scope="replicated")
        table_users.pop("table:1", None)
    if wildcard:
        colocations.append(RenderCoLocation(tuple(sorted(set().union(*table_users.values()))), "dynamic_table_domain"))
    for key, stages in sorted(table_users.items()):
        colocations.append(RenderCoLocation(tuple(sorted(stages)), "shared_" + key))
    return RenderResourceAnalysis(
        tuple(sorted(accesses, key=lambda r: (r.resource, r.stage, r.node, r.access))),
        tuple(sorted(colocations, key=lambda c: (c.reason, c.stages))),
        tuple(sorted(helpers, key=lambda h: h.id)),
        tuple(sorted(blockers, key=lambda d: (d.code, d.stages, d.detail))), tuple(sorted(hashes.items())), tuple(patch_work),
    )
