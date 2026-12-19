"""Lower the explicit performance graph to ordered Csound patches and audio strips.

The graph and control manifest are also used by runtime updates and offline export.
No patch definitions are mutated by this lowering.
"""

from __future__ import annotations

from collections import defaultdict
from hashlib import sha256
import heapq
import math

from backend.app.services import compiler_singer as singer
from backend.app.models.audio import (
    AudioDiagnostic,
    AudioGraph,
    AudioRoute,
    MixerSend,
    MixerState,
    MixerStrip,
    linear_gain,
    legacy_gain,
)
from backend.app.models.session import CompileArtifact
from backend.app.services.audio_feedback import FEEDBACK_MESSAGE, feedback_diagnostics
from backend.app.services.audio_port_names import audio_port_names
from backend.app.services.audio_routing_service import resolve_audio_routes
from backend.app.services.compiler_common import CompilationError, CompilationProfile
from backend.app.services.compiler_graph import compile_graph_context, resolve_shared_engine, validate_target_channels
from backend.app.services.performance_controller_service import controller_manifest_for_targets, controller_setter_lines
from backend.app.services.compiler_sample_player import has_sample_player, setup_sample_tables
from backend.app.services.orc_metadata import format_csd_comment_value, instrument_metadata_comments
from backend.app.services.internal_master import MASTER, internal_master_target
from backend.app.services.compiler_legato import LEGATO_OPCODES, collector_lines, has_legato, panic_listener_lines
from backend.app.services.compiler_waveguide import waveguide_header
from backend.app.services.compiler_granular import granular_header
from backend.app.services.compiler_swept_gate import swept_gate_header
from backend.app.services.compiler_dx7 import dx7_header
from backend.app.services.compiler_fm6 import fm6_header
from backend.app.services.insert_bypass import bypass_ports
from backend.app.models.render_plan import RenderConnection
from backend.app.services.compiler_stage_lowering import (
    AlwaysOn, ControlInit, Dx7BankSetup, LoweredMixer, LoweredStage, MidiAssignment, SampleTableSetup, ScopedSetup, SoundFontSetup,
    instance_connections, route_connections,
)


OUTPUT = "$output"


def token(value: str) -> str:
    return sha256(value.encode()).hexdigest()[:24]


def channel(kind: str, identity: str, control: str) -> str:
    return f"__vcs_mixer_{kind}_{token(identity)}_{control}"


def port(value: str) -> str:
    return "p_" + token(value)


def legacy_audio_graph(targets) -> AudioGraph:
    return audio_graph_from_routes(resolve_audio_routes(targets))


def audio_graph_from_routes(routes) -> AudioGraph:
    return AudioGraph(
        routes=[
            AudioRoute(
                id="legacy_" + token("\0".join((r.source_assignment_id, r.source_port_name, r.target_assignment_id))),
                sourceId=r.source_assignment_id,
                sourcePort=r.source_port_name,
                targetId=r.target_assignment_id,
                targetPort=r.target_port_name,
            )
            for r in routes
        ]
    )


def normalize_audio_inputs(targets, graph, mixer, levels):
    """Compatibility boundary shared by session validation, creation and export."""
    has_levels = any(value is not None for value in levels)
    has_legacy_routes = any(t.effect_routes or t.effect_source_ids for t in targets)
    if graph is not None:
        if has_levels or has_legacy_routes:
            raise CompilationError(["Do not combine legacy Level/routing and the explicit audio graph."])
        return graph, mixer
    if not has_levels and not mixer.strips and not mixer.sends:
        return graph, mixer
    if has_levels and mixer.strips:
        raise CompilationError(["Legacy Level and mixer gain cannot both be supplied."])
    strips = dict(mixer.strips)
    if has_levels:
        strips = {
            t.assignment_id: MixerStrip(gainDb=legacy_gain(value)) for t, value in zip(targets, levels, strict=True)
        }
    return legacy_audio_graph(targets), mixer.model_copy(update={"strips": strips})


def _reachable(start: str, adjacency: dict[str, list[str]], *, blocked: set[str] | None = None) -> set[str]:
    seen, todo = set(), [start]
    while todo:
        current = todo.pop()
        if current not in seen and (blocked is None or current not in blocked):
            seen.add(current)
            todo.extend(adjacency.get(current, []))
    return seen


class ResolvedMixerGraph:
    def __init__(self, targets, graph: AudioGraph, *, live_bypass=True):
        self.targets = targets
        self.graph = graph
        self.by_id = {t.assignment_id: t for t in targets}
        if None in self.by_id or len(self.by_id) != len(targets):
            raise CompilationError(["Audio mixing requires unique, stable instance IDs."])
        if len(targets) > 64:
            raise CompilationError(["A performance supports at most 64 patch instances."])
        if MASTER in self.by_id or OUTPUT in self.by_id:
            raise CompilationError(["Rack instances cannot use reserved audio endpoint IDs."])
        if graph.master_id == MASTER:
            self.by_id[MASTER] = internal_master_target()
        self.live_bypass = live_bypass
        self.bypass_ports = {
            identity: ports for identity, target in self.by_id.items()
            if identity in graph.insert_owners and target.always_on
            and (ports := bypass_ports(target.patch.graph))
        }
        self.raw_ports: dict[str, dict[str, list[str]]] = {}
        self.direct_ports: dict[str, dict[str, tuple[str, str]]] = {}
        self.sides: dict[str, dict[str, str]] = {}
        self.mono_ports: dict[str, set[str]] = {}
        self.route_pans: dict[str, str] = {}
        self.sidechain_routes: list[str] = []
        self.diagnostics: list[AudioDiagnostic] = []
        self.edges: list[tuple[str, str]] = []
        self.routes = list(graph.routes)
        errors = []
        for identity, target in self.by_id.items():
            if self.raw_stage(identity) != f"patch:{identity}":
                self.edges.append((f"patch:{identity}", self.raw_stage(identity)))
            names = audio_port_names(target.patch.graph, opcode="outleta")
            if any(
                name.startswith("__vcs_") for name in [*names, *audio_port_names(target.patch.graph, opcode="inleta")]
            ):
                errors.append(f"Patch '{target.patch.name}' uses the reserved __vcs_ audio namespace.")
            raw = {name: [name] for name in names}
            direct = {}
            for node in target.patch.graph.nodes:
                if node.opcode == "outs":
                    pair = tuple(f"__vcs_direct_{token(node.id)}_{side}" for side in ("left", "right"))
                    direct[node.id] = pair
                    for side, name in zip(("left", "right"), pair, strict=True):
                        raw.setdefault(f"$direct.{side}", []).append(name)
            self.raw_ports[identity] = raw
            self.direct_ports[identity] = direct
            sides = {}
            lower = {name.lower(): name for name in raw}
            for name in raw:
                n = name.lower()
                if n in {"l", "left"} or n.endswith("left") or (n.endswith("l") and n[:-1] + "r" in lower):
                    sides[name] = "left"
                elif n in {"r", "right"} or n.endswith("right") or (n.endswith("r") and n[:-1] + "l" in lower):
                    sides[name] = "right"
            self.mono_ports[identity] = set()
            interface = target.patch.graph.audio_interface
            if interface:
                for group in interface.groups:
                    available = (
                        raw if group.direction == "output" else audio_port_names(target.patch.graph, opcode="inleta")
                    )
                    if any(name not in available for name in group.ports):
                        errors.append(f"Patch '{target.patch.name}' has a broken audio group '{group.name}'.")
                    if group.direction == "output" and group.layout == "mono":
                        self.mono_ports[identity].update(group.ports)
                        for p in group.ports:
                            sides.pop(p, None)
                    if group.direction == "output" and group.layout == "stereo" and len(group.ports) == 2:
                        sides.update(dict(zip(group.ports, ("left", "right"), strict=True)))
            self.sides[identity] = sides
            for name in raw:
                replaced = any(
                    r.target_id == identity and r.target_stage == "strip" and r.target_port == name for r in self.routes
                )
                if not replaced:
                    self.edges.append((self.raw_stage(identity), f"strip:{identity}"))
            for side in ("left", "right"):
                name = f"$direct.{side}"
                redirected = any(
                    r.source_id == identity and r.source_port == name and r.kind == "main" for r in self.routes
                )
                if name in raw and not redirected:
                    self.routes.append(
                        AudioRoute(
                            id="direct_" + token(identity + side),
                            sourceId=identity,
                            sourcePort=name,
                            targetId=OUTPUT,
                            targetPort=side,
                            kind="main",
                        )
                    )
        if graph.master_id is not None and graph.master_id not in self.by_id:
            errors.append("Master references a missing rack instance.")
        for route in self.routes:
            if route.source_id not in self.by_id or route.source_port not in self.raw_ports.get(route.source_id, {}):
                errors.append(f"Route '{route.id}' references a missing source or output '{route.source_port}'.")
            if route.target_id == OUTPUT:
                if route.target_port not in {"left", "right"}:
                    errors.append(f"Route '{route.id}' must select the left or right audio output.")
            elif route.target_id not in self.by_id:
                errors.append(f"Route '{route.id}' references a missing destination.")
            else:
                ports = (
                    self.raw_ports[route.target_id]
                    if route.target_stage == "strip"
                    else audio_port_names(self.by_id[route.target_id].patch.graph, opcode="inleta")
                )
                if route.target_port not in ports:
                    errors.append(f"Route '{route.id}' references missing destination port '{route.target_port}'.")
            source_stage = self.raw_stage(route.source_id) if route.source_stage == "raw" else "strip:" + route.source_id
            target_stage = (
                OUTPUT
                if route.target_id == OUTPUT
                else ("patch" if route.target_stage == "input" else "strip") + ":" + route.target_id
            )
            self.edges.extend([(source_stage, "route:" + route.id), ("route:" + route.id, target_stage)])
        # Equal-power pan is only introduced by an explicit mono-to-stereo pair.
        for route in self.routes:
            if route.source_port not in self.mono_ports.get(route.source_id, set()) or route.source_stage != "strip":
                continue
            target = self.by_id.get(route.target_id)
            interface = target.patch.graph.audio_interface if target else None
            stereo_groups = (
                [["left", "right"]]
                if route.target_id == OUTPUT
                else [
                    g.ports
                    for g in (interface.groups if interface else [])
                    if g.direction == "input" and g.layout == "stereo"
                ]
            )
            for pair in stereo_groups:
                if route.target_port in pair and all(
                    any(
                        r.source_id == route.source_id
                        and r.source_port == route.source_port
                        and r.target_id == route.target_id
                        and r.target_port == p
                        and r.kind == route.kind
                        for r in self.routes
                    )
                    for p in pair
                ):
                    self.route_pans[route.id] = "left" if route.target_port == pair[0] else "right"
        for route in self.routes:
            target = self.by_id.get(route.target_id)
            interface = target.patch.graph.audio_interface if target else None
            if interface and any(g.purpose == "sidechain" and route.target_port in g.ports for g in interface.groups):
                self.sidechain_routes.append(route.id)
        for processor, owner in graph.insert_owners.items():
            if processor not in self.by_id or owner not in self.by_id or processor == owner:
                errors.append("Insert ownership references a missing or invalid instance.")
        if len({r.id for r in self.routes}) != len(self.routes):
            errors.append("An explicit route ID collides with a generated direct-output route ID.")
        if errors:
            raise CompilationError(errors)
        stages = {
            OUTPUT,
            *("patch:" + i for i in self.by_id),
            *("strip:" + i for i in self.by_id),
            *(self.raw_stage(i) for i in self.by_id),
            *("route:" + r.id for r in self.routes),
        }
        adjacency: dict[str, list[str]] = defaultdict(list)
        indegree = dict.fromkeys(stages, 0)
        for source, dest in set(self.edges):
            adjacency[source].append(dest)
            indegree[dest] += 1
        ready = [s for s in stages if not indegree[s]]
        heapq.heapify(ready)
        self.order = []
        while ready:
            current = heapq.heappop(ready)
            self.order.append(current)
            for dest in adjacency[current]:
                indegree[dest] -= 1
                if not indegree[dest]:
                    heapq.heappush(ready, dest)
        if len(self.order) != len(stages):
            diagnostics = feedback_diagnostics(self.edges, self.routes, self.by_id, graph.insert_owners)
            raise CompilationError([FEEDBACK_MESSAGE, *(d.message for d in diagnostics)], audio_diagnostics=diagnostics)
        self.adjacency = adjacency
        for identity, target in self.by_id.items():
            if OUTPUT not in _reachable("patch:" + identity, adjacency):
                self.diagnostics.append(
                    AudioDiagnostic(
                        code="no_output_path",
                        instanceId=identity,
                        message=f"{target.patch.name}: no path to audio output.",
                    )
                )
            inlets = audio_port_names(target.patch.graph, opcode="inleta")
            if identity != MASTER and inlets and not any(r.target_id == identity and r.target_stage == "input" for r in self.routes):
                self.diagnostics.append(
                    AudioDiagnostic(
                        code="no_audio_source",
                        instanceId=identity,
                        message=f"{target.patch.name}: no connected audio source.",
                    )
                )
            outgoing = [r for r in self.routes if r.source_id == identity]
            direct_outputs: dict[str, set[str]] = defaultdict(set)
            for route in outgoing:
                if route.target_id == OUTPUT:
                    direct_outputs[route.source_stage].add("route:" + route.id)
            # A serial insert ultimately uses its owner's direct output routes.
            # Block each stage's whole stereo exit when looking for another path;
            # raw bypasses and separate routed exits must still be reported.
            if any(
                OUTPUT in _reachable("route:" + r.id, adjacency, blocked=direct_routes)
                for direct_routes in direct_outputs.values()
                for r in outgoing if r.target_id != OUTPUT
            ):
                self.diagnostics.append(
                    AudioDiagnostic(
                        code="parallel_output",
                        instanceId=identity,
                        message=f"{target.patch.name}: direct and routed output paths are both present.",
                    )
                )

        for identity, target in self.by_id.items():
            interface = target.patch.graph.audio_interface
            if identity == MASTER and not any(r.target_id == MASTER for r in self.routes):
                continue
            for direction, ports in (
                ("input", audio_port_names(target.patch.graph, opcode="inleta")),
                ("output", list(self.raw_ports[identity])),
            ):
                connected = {
                    r.target_port if direction == "input" else r.source_port
                    for r in self.routes
                    if (r.target_id if direction == "input" else r.source_id) == identity
                }
                unused = set(ports) - connected
                if unused:
                    self.diagnostics.append(
                        AudioDiagnostic(
                            code="unconnected_" + direction,
                            direction=direction, ports=sorted(unused),
                            instanceId=identity,
                            message=f"{target.patch.name}: unconnected {direction} ports: {', '.join(sorted(unused))}.",
                        )
                    )
                groups = [
                    g.ports
                    for g in (interface.groups if interface else [])
                    if g.direction == direction and g.layout == "stereo"
                ]
                if not groups and {"left", "right"}.issubset(ports):
                    groups = [["left", "right"]]
                for pair in groups:
                    if 0 < len(set(pair) & connected) < len(pair):
                        self.diagnostics.append(
                            AudioDiagnostic(
                                code="incomplete_stereo",
                                direction=direction, ports=[p for p in pair if p not in connected],
                                instanceId=identity,
                                message=f"{target.patch.name}: incomplete stereo {direction}: {' / '.join(pair)}.",
                            )
                        )

    def raw_stage(self, identity):
        return ("bypass:" if self.live_bypass and identity in self.bypass_ports else "patch:") + identity

    def manifest(self) -> dict:
        return {
            "instanceIds": list(self.by_id),
            "routeIds": [r.id for r in self.graph.routes],
            "routes": [r.model_dump(by_alias=True) for r in self.routes],
            "edges": self.edges,
            "masterId": self.graph.master_id,
            "sides": self.sides,
            "routePans": self.route_pans,
            "stripMidiChannels": {i: t.midi_channel for i, t in self.by_id.items() if not t.always_on},
            "sidechainRoutes": self.sidechain_routes,
            "bypassInstanceIds": list(self.bypass_ports),
            "instrumentReferences": {
                identity: str(self.order.index("patch:" + identity) + 1) for identity in self.by_id
                if "patch:" + identity in self.order
            },
            "meters": {
                identity: {key: channel("meter", identity, key) for key in ("peakL", "peakR", "rmsL", "rmsR")}
                for identity in [*self.by_id, OUTPUT]
            },
        }


def open_mixer_routes(manifest: dict, mixer: MixerState) -> set[str]:
    adjacency: dict[str, list[str]] = defaultdict(list)
    reverse: dict[str, list[str]] = defaultdict(list)
    for source, dest in manifest["edges"]:
        adjacency[source].append(dest)
        reverse[dest].append(source)
    solos = ["strip:" + i for i, s in mixer.strips.items() if s.solo and i != manifest.get("masterId")]
    active_routes = set()
    for selected in solos:
        active_routes.update(_reachable(selected, adjacency))
        active_routes.update(_reachable(selected, reverse))
    # Keep designated sidechain dependencies for downstream processors without
    # opening their sources' unrelated dry branches.
    for route_id in manifest.get("sidechainRoutes", []):
        node = "route:" + route_id
        if solos and any(dest in active_routes for dest in adjacency.get(node, [])):
            active_routes.update(_reachable(node, reverse))
    return {r["id"] for r in manifest["routes"]
            if not mixer.strips.get(r["sourceId"], MixerStrip()).mute
            and (not solos or "route:" + r["id"] in active_routes)}


def mixer_control_values(manifest: dict, mixer: MixerState) -> dict[str, float]:
    values = {}
    open_routes = open_mixer_routes(manifest, mixer)
    for identity in manifest["instanceIds"]:
        strip = mixer.strips.get(identity, MixerStrip())
        if identity in manifest.get("bypassInstanceIds", []):
            values[channel("strip", identity, "bypass")] = float(strip.bypass)
        values[channel("strip", identity, "gain")] = linear_gain(strip.gain_db)
        values[channel("strip", identity, "left")] = 1.0 - max(0.0, strip.balance)
        values[channel("strip", identity, "right")] = 1.0 + min(0.0, strip.balance)
        values[channel("strip", identity, "mute")] = 0.0 if strip.mute else 1.0
    for row in manifest["routes"]:
        route = AudioRoute.model_validate(row)
        state = mixer.sends.get(route.id, MixerSend() if route.kind == "send" else MixerSend(gainDb=0))
        strip = mixer.strips.get(route.source_id, MixerStrip())
        gate = route.id in open_routes
        values[channel("route", route.id, "gain")] = linear_gain(state.gain_db) * float(gate)
        values[channel("route", route.id, "post")] = float(state.tap == "post")
        pan_side = manifest.get("routePans", {}).get(route.id)
        angle = (strip.balance + 1) * math.pi / 4
        values[channel("route", route.id, "pan")] = (
            (math.cos(angle) if pan_side == "left" else math.sin(angle)) if pan_side else 1.0
        )
    return values


def validate_mixer_assignments(manifest, mixer):
    if set(mixer.strips) - set(manifest["instanceIds"]) or set(mixer.sends) - set(manifest["routeIds"]):
        raise CompilationError(["Mixer controls reference an unknown instance or route."])
    assigned_sends = {identity for identity, send in mixer.sends.items() if send.gain_cc is not None}
    if assigned_sends - {route["id"] for route in manifest["routes"] if route["kind"] == "send"}:
        raise CompilationError(["Send gain MIDI assignments require an existing send route."])
    invalid = {identity for identity, strip in mixer.strips.items() if strip.bypass} - set(manifest.get("bypassInstanceIds", []))
    if invalid:
        raise CompilationError(["Bypass requires a continuous insert with matching main input/output channels: " + ", ".join(sorted(invalid))])


RAMP_OPCODE = """opcode vcs_mixer_ramp, a, ki
 setksmps 1
 kTarget, iInitial xin
 kValue init iInitial
 kPrevious init iInitial
 kRemaining init 0
 if kTarget != kPrevious then
  kRemaining = 0.02
  kPrevious = kTarget
 endif
 if kRemaining > 0 then
  kValue = kValue + (kTarget - kValue) / max(1, kRemaining * kr)
  kRemaining = max(0, kRemaining - 1 / kr)
 else
  kValue = kTarget
 endif
 aValue interp kValue
 if timeinstk() == 1 then
  aValue = iInitial
 endif
 xout aValue
endop"""


# Preserve the sample-rate smoother while a target is moving. The extra
# block lets it finish and store the exact target before its state is parked.
SETTLED_RAMP_OPCODE = RAMP_OPCODE.replace("opcode vcs_mixer_ramp,", "opcode vcs_mixer_active_ramp,") + """
opcode vcs_mixer_ramp, a, ki
 kTarget, iInitial xin
 kPrevious init iInitial
 kBlocksLeft init 1
 if kTarget != kPrevious then
  kBlocksLeft = ceil(0.02 * sr / ksmps) + 1
  kPrevious = kTarget
 endif
 if kBlocksLeft > 0 then
  aValue vcs_mixer_active_ramp kTarget, iInitial
  kBlocksLeft -= 1
 else
  aValue = kTarget
 endif
 xout aValue
endop"""


def _mixer_stage_comments(stage, resolved, mixer, names, manifest, routes_by_id):
    text = format_csd_comment_value

    def label(identity):
        if identity == OUTPUT:
            return "Audio Output"
        return f"{resolved.by_id[identity].patch.name} [{identity}]"

    def gain(value):
        return "silence" if value is None else f"{value:g} dB"

    if stage.startswith("bypass:"):
        return ["; Live insert bypass: 20 ms crossfade; processor state continues running."]
    if stage.startswith("patch:"):
        identity = stage[6:]
        target = resolved.by_id[identity]
        comments = instrument_metadata_comments(target, names[stage])
        trigger = "continuous (alwayson)" if target.always_on else f"MIDI channel {target.midi_channel} / score notes"
        if singer.has_singer(target.patch):
            trigger = "prepared Score phrases"
        comments.append(f"; trigger: {trigger}; score instrument number: {manifest['instrumentReferences'][identity]}")
        if identity == resolved.graph.master_id:
            comments.append("; role: Master processor; only audio explicitly routed here passes through Master.")
        if identity in resolved.graph.insert_owners:
            comments.append("; insert for: " + text(label(resolved.graph.insert_owners[identity])))
        return comments
    if stage.startswith("strip:"):
        identity = stage[6:]
        strip = mixer.strips.get(identity, MixerStrip())
        return [
            "; mixer strip: " + text(label(identity)),
            f"; initial gain: {gain(strip.gain_db)}; balance/pan: {strip.balance:g}; "
            f"mute: {str(strip.mute).lower()}; solo: {str(strip.solo).lower()}",
            "; Voices and insert returns sum before the strip; pre taps precede balance/fader, post taps follow them.",
        ]
    if stage.startswith("route:"):
        route = routes_by_id[stage[6:]]
        send = mixer.sends.get(route.id, MixerSend() if route.kind == "send" else MixerSend(gainDb=0))
        source = f"{label(route.source_id)} port:{route.source_port} stage:{route.source_stage}"
        destination = f"{label(route.target_id)} port:{route.target_port} stage:{route.target_stage}"
        tap = "raw (before strip)" if route.source_stage == "raw" else f"{send.tap}-fader"
        comments = [
            f"; audio route:{text(route.id)} kind:{route.kind}",
            "; from: " + text(source) + " -> " + text(destination),
            f"; tap: {tap}; initial route gain: {gain(send.gain_db)}; source mute and mixer solo gate this route.",
        ]
        if route.id in resolved.sidechain_routes:
            comments.append("; sidechain input: retained as a processing dependency when soloing downstream audio.")
        if route.target_id == OUTPUT and route.source_id != resolved.graph.master_id:
            comments.append("; Direct Audio Output: this path bypasses Master processing and gain.")
        return comments
    return ["; Final Audio Output: sums all routed paths, including direct paths that bypass Master."]


def lower_mixer_bundle(
    service,
    targets,
    graph,
    mixer,
    *,
    midi_input,
    rtmidi_module,
    packaged_asset_paths: frozenset[str] = frozenset(),
    hrtf_directory=None,
    performance_input_mode="midi",
    profile: CompilationProfile = CompilationProfile.LIVE,
    external_controller_setter=False,
    offline_mixer=None,
    private_table_limits=None,
    engine_config=None,
    controller_manifest=None,
):
    validate_target_channels(targets, phrase_files=profile == CompilationProfile.OFFLINE)
    live_mixer = profile == CompilationProfile.LIVE
    resolved = ResolvedMixerGraph(targets, graph, live_bypass=live_mixer)
    validate_mixer_assignments(resolved.manifest(), mixer)
    omitted = {identity for identity, strip in mixer.strips.items() if strip.bypass} if not live_mixer else set()
    resolved.order = [stage for stage in resolved.order if stage not in {"patch:" + identity for identity in omitted}]
    manifest = resolved.manifest()
    if not live_mixer:
        manifest["meters"] = {}
    legato_ids = [identity for identity, target in resolved.by_id.items() if identity not in omitted and has_legato(target.patch)]
    static, automation = offline_mixer or ({}, {})
    moving = {c.channel: c for group in automation.values() for c in group}
    setter_count = int(not live_mixer and (bool(moving) or any(t.performance_controller_midi_ccs for t in targets if t.assignment_id not in omitted)))
    listener_count = int(bool(legato_ids) and performance_input_mode != "score")
    legato_refs = {identity: str(index) for index, identity in enumerate(legato_ids, 1 + listener_count + setter_count)}
    if legato_refs or setter_count:
        manifest["instrumentReferences"] = {identity: str(int(ref) + len(legato_refs) + listener_count + setter_count)
                                            for identity, ref in manifest["instrumentReferences"].items()}
        manifest["noteInstrumentReferences"] = {**manifest["instrumentReferences"], **legato_refs}
        manifest["legatoInstanceIds"] = list(legato_refs)
    controls = mixer_control_values(manifest, mixer)
    controls.update(static)
    manifest["initialControls"] = controls
    engine = engine_config or resolve_shared_engine(targets)
    emitter = service._orchestra_emitter
    quote = emitter._format_csound_string
    names = {stage: "vcs_mix_" + token(stage) for stage in resolved.order}
    header = [
        f"sr = {engine.sr}",
        f"ksmps = {engine.ksmps}",
        f"nchnls = {engine.nchnls}",
        f"0dbfs = {engine.zero_dbfs}",
        *([RAMP_OPCODE if engine.ksmps == 1 else SETTLED_RAMP_OPCODE] if live_mixer or moving else []),
        *(f"gk{name} init {controls[name]:.17g}" for name in moving),
        "; Mixer routing: patch, strip and route instruments execute in signal-flow order.",
    ]
    sample_targets = [target for target in targets if target.assignment_id not in omitted]
    sample_setup, sample_bindings = setup_sample_tables(
        sample_targets, [manifest["instrumentReferences"][target.assignment_id] for target in sample_targets],
        stored_filecode=service.sample_filecode, live=live_mixer,
    )
    if sample_setup:
        header.append(SampleTableSetup(tuple(sample_setup)))
    if sample_bindings:
        manifest["sampleBindings"] = sample_bindings
    if controller_manifest is None:
        controller_manifest = controller_manifest_for_targets(targets, service._opcode_service, omitted=omitted)
    if setter_count and not external_controller_setter:
        header += controller_setter_lines(controller_manifest)
    header += waveguide_header([target for target in targets if target.assignment_id not in omitted])
    header += granular_header([target for target in targets if target.assignment_id not in omitted])
    header += swept_gate_header([target for target in targets if target.assignment_id not in omitted])
    included_targets = [target for target in targets if target.assignment_id not in omitted]
    header += fm6_header(included_targets)
    dx7_setup = dx7_header(included_targets, preallocate=live_mixer)
    if dx7_setup:
        header.append(Dx7BankSetup(tuple(dx7_setup)))
    if live_mixer:
        header += [ControlInit(name, value) for name, value in controls.items()]
    else:
        header.append("; Offline mixer: saved coefficients; no interactive mixer controls or meters.")
    if legato_refs:
        header.append(LEGATO_OPCODES)
        for identity, ref in legato_refs.items():
            header.append(ScopedSetup(tuple(collector_lines(identity, int(ref), performance_input_mode)), ("patch:" + identity,)))
        if listener_count:
            header.append(ScopedSetup(tuple(panic_listener_lines([(identity, resolved.by_id[identity].midi_channel) for identity in legato_ids], instrument_number=1 + setter_count)), tuple("patch:" + identity for identity in legato_ids)))
    if performance_input_mode == "score":
        header += emitter.score_controller_header_lines()
    else:
        header += [
            "massign 0, 0",
            *[
                MidiAssignment("patch:" + t.assignment_id, t.midi_channel, manifest.get("noteInstrumentReferences", manifest["instrumentReferences"])[t.assignment_id])
                for t in targets
                if not t.always_on and t.midi_channel > 0 and not has_sample_player(t.patch) and not singer.has_singer(t.patch)
            ],
        ]
    bodies = {}
    sfloads = []
    warnings = [d.message for d in resolved.diagnostics]
    bypass_connections = set()

    def connect(source, outlet, target, inlet):
        if target.startswith("patch:") and target[6:] in omitted:
            return
        if source.startswith("patch:") and source[6:] in omitted:
            identity = source[6:]
            raw = next((name for name, originals in resolved.raw_ports[identity].items() if outlet in originals), None)
            dry_input = resolved.bypass_ports[identity].get(raw)
            for route in resolved.routes:
                if route.target_id == identity and route.target_stage == "input" and route.target_port == dry_input:
                    key = (identity, raw, route.id, target, inlet)
                    if key not in bypass_connections:
                        bypass_connections.add(key)
                        connect("route:" + route.id, "out", target, inlet)
            return
        header.append(RenderConnection(source, outlet, target, inlet))

    def parameter(lines, identity, kind, field, variable):
        # Retain parameter identity here so future authored automation can emit a
        # time-varying coefficient independently of the note input mode.
        name = channel(kind, identity, field)
        if live_mixer:
            lines += [
                f"k_{variable} chnget {quote(name)}",
                f"a_{variable} vcs_mixer_ramp k_{variable}, {controls[name]:.17g}",
            ]
        elif name in moving:
            lines.append(f"a_{variable} vcs_mixer_ramp gk{name}, {controls[name]:.17g}")
        else:
            lines.append(f"a_{variable} = {controls[name]:.17g}")

    def meters(lines, identity, left, right):
        for side, signal in (("L", left), ("R", right)):
            lines += [
                f"k_peak{side} max_k {signal}, k_meter, 1",
                f"k_rms{side} rms {signal}",
                f"chnset k_peak{side} / {engine.zero_dbfs}, {quote(channel('meter', identity, 'peak' + side))}",
                f"chnset k_rms{side} / {engine.zero_dbfs}, {quote(channel('meter', identity, 'rms' + side))}",
            ]

    for identity, target in resolved.by_id.items():
        stage = "patch:" + identity
        if identity == MASTER:
            left, right = resolved.direct_ports[identity]["output"]
            bodies[stage] = [
                'a_left inleta "left"', 'a_right inleta "right"',
                f"outleta {quote(left)}, a_left", f"outleta {quote(right)}, a_right",
            ]
        elif identity not in omitted:
            compiled = emitter.compile_instrument_lines(
                target.patch,
                graph_context=compile_graph_context(target.patch.graph, service._opcode_service),
                instrument_number=int(manifest["instrumentReferences"][identity]),
                instrument_name=names[stage],
                global_scope_key=token(identity),
                instance_id=identity,
                sample_rate=engine.sr, hrtf_directory=hrtf_directory,
                packaged_asset_paths=packaged_asset_paths,
                performance_input_mode=performance_input_mode,
                score_midi_channel=target.midi_channel,
                direct_output_ports=resolved.direct_ports[identity],
                performance_controllers=controller_manifest.get(identity, {}),
                live_controllers=profile == CompilationProfile.LIVE,
                offline_live_controllers=target.offline_live_controllers,
                legato_identity=identity if identity in legato_refs else None,
                private_table_limit=(private_table_limits or {}).get(stage),
                dx7_banks=target.dx7_banks,
                dx7_rack_preview=target.dx7_rack_preview,
                preallocate_dx7=live_mixer,
                sampler_mapped=bool(target.samples),
                fm6_preview=target.fm6_preview,
            )
            bodies[stage] = compiled.instrument_lines
            header.append(ScopedSetup(tuple(compiled.global_header_lines), (stage,)))
            sfloads.extend((stage, request) for request in compiled.sfload_global_requests)
            warnings += compiled.diagnostics
        if live_mixer:
            header.extend(instance_connections(resolved, identity))
        if live_mixer and identity in resolved.bypass_ports:
            bypass_stage = resolved.raw_stage(identity)
            bypass_lines = []
            # Read all inlet buffers before publishing outlets. Interleaving
            # inleta/outleta can clobber the sibling channel's bus buffer.
            bypass_outlets = []
            parameter(bypass_lines, identity, "strip", "bypass", "bypass")
            for raw_name, originals in resolved.raw_ports[identity].items():
                signal = port(raw_name)
                bypass_lines += [
                    f'a_wet_{signal} inleta {quote("wet_" + signal)}',
                    f'a_dry_{signal} inleta {quote("dry_" + signal)}',
                    f'a_mix_{signal} = a_wet_{signal} * (1 - a_bypass) + a_dry_{signal} * a_bypass',
                ]
                bypass_outlets.append(f'outleta {quote(signal)}, a_mix_{signal}')
            bodies[bypass_stage] = bypass_lines + bypass_outlets
        lines = ["k_meter metro 15"] if live_mixer else []
        for field in ("gain", "left", "right", "mute") if live_mixer else ("gain", "left", "right"):
            parameter(lines, identity, "strip", field, field)
        meter_sides = {"left": [], "right": []}
        interface = target.patch.graph.audio_interface
        main_group = next((g for g in interface.groups if g.id == interface.main_output), None) if interface else None
        meter_ports = set(main_group.ports) if main_group else set(resolved.raw_ports[identity])
        mono_pan_ports = {
            r.source_port for r in resolved.routes if r.source_id == identity and r.id in resolved.route_pans
        }
        if live_mixer and mono_pan_ports:
            for side in ("left", "right"):
                representative = next(
                    r for r in resolved.routes if r.source_id == identity and resolved.route_pans.get(r.id) == side
                )
                parameter(lines, representative.id, "route", "pan", "meter_pan_" + side)
        outlets = []
        for raw_name, originals in resolved.raw_ports[identity].items():
            inlet = port(raw_name)
            if not live_mixer and not any(
                r.target_id == identity and r.target_stage == "strip" and r.target_port == raw_name
                for r in resolved.routes
            ):
                for original in [inlet] if resolved.raw_stage(identity) != stage else originals:
                    connect(resolved.raw_stage(identity), original, "strip:" + identity, inlet)
            var = "a_" + inlet
            lines += [f"{var} inleta {quote(inlet)}"]
            side = resolved.sides[identity].get(raw_name)
            balance = f" * a_{side}" if side else ""
            lines += [f"{var}_post = {var} * a_gain{balance}"]
            outlets += [f"outleta {quote('pre_' + inlet)}, {var}", f"outleta {quote('post_' + inlet)}, {var}_post"]
            if live_mixer and raw_name in meter_ports:
                if raw_name in mono_pan_ports:
                    for meter_side in ("left", "right"):
                        meter_sides[meter_side].append(var + "_post * a_mute * a_meter_pan_" + meter_side)
                else:
                    meter_sides[side or "left"].append(var + "_post * a_mute")
        if live_mixer:
            for side in ("left", "right"):
                lines.append(f"a_meter_{side} = " + (" + ".join(meter_sides[side]) or "0"))
            meters(lines, identity, "a_meter_left", "a_meter_right")
        bodies["strip:" + identity] = lines + outlets
    for route in resolved.routes:
        stage = "route:" + route.id
        if live_mixer:
            header.extend(route_connections(resolved, route))
        lines = []
        if route.source_stage == "raw":
            raw_stage = resolved.raw_stage(route.source_id)
            originals = ([port(route.source_port)] if raw_stage.startswith("bypass:")
                         else resolved.raw_ports[route.source_id][route.source_port])
            if not live_mixer:
                for original in originals:
                    connect(raw_stage, original, stage, "pre")
            lines += ['a_signal inleta "pre"']
        else:
            if not live_mixer:
                for tap in ("pre", "post"):
                    connect("strip:" + route.source_id, tap + "_" + port(route.source_port), stage, tap)
            parameter(lines, route.id, "route", "post", "post")
            parameter(lines, route.id, "route", "pan", "pan")
            lines += [
                'a_pre inleta "pre"',
                'a_post_signal inleta "post"',
                "a_signal = a_pre * (1 - a_post) + a_post_signal * a_post * a_pan",
            ]
        parameter(lines, route.id, "route", "gain", "send")
        lines += ['a_route_output = a_signal * a_send', 'outleta "out", a_route_output']
        dest = (
            OUTPUT
            if route.target_id == OUTPUT
            else ("strip:" if route.target_stage == "strip" else "patch:") + route.target_id
        )
        inlet = port(route.target_port) if route.target_stage == "strip" else route.target_port
        if not live_mixer:
            connect(stage, "out", dest, inlet)
        bodies[stage] = lines
    output = ['a_left inleta "left"', 'a_right inleta "right"', "outs a_left, a_right"]
    if live_mixer:
        output.append("k_meter metro 15")
        meters(output, OUTPUT, "a_left", "a_right")
    bodies[OUTPUT] = output
    if sfloads:
        header.append(SoundFontSetup(tuple(sfloads)))
    header.append("; Continuous patches and mixer stages start with alwayson; note instruments start from MIDI/score events.")
    for stage in resolved.order:
        if not stage.startswith("patch:") or resolved.by_id[stage[6:]].always_on or stage[6:] in legato_refs:
            header.append(AlwaysOn(stage))
    routes_by_id = {route.id: route for route in resolved.routes}
    stages = tuple(LoweredStage(stage, names[stage], str(index + len(legato_refs) + listener_count + setter_count),
        (f"; mixer stage {format_csd_comment_value(stage)}",
         *_mixer_stage_comments(stage, resolved, mixer, names, manifest, routes_by_id)),
        tuple(bodies[stage])) for index, stage in enumerate(resolved.order, 1))
    return LoweredMixer(tuple(header), stages, tuple(warnings), manifest, engine)


def compile_mixer_bundle(service, targets, graph, mixer, *, midi_input, rtmidi_module, **kwargs):
    lowered = lower_mixer_bundle(service, targets, graph, mixer, midi_input=midi_input,
                                rtmidi_module=rtmidi_module, **kwargs)
    orc = lowered.orchestra()
    return CompileArtifact(
        orc=orc,
        csd=service._wrap_csd(orc, midi_input, rtmidi_module,
            software_buffer=lowered.engine.software_buffer, hardware_buffer=lowered.engine.hardware_buffer),
        diagnostics=list(lowered.diagnostics), manifest=lowered.manifest,
    )
