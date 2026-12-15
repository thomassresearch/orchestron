#!/usr/bin/env python3
from __future__ import annotations

import argparse
import copy
from dataclasses import dataclass
import json
import math
import os
from pathlib import Path
import re
import sys
from typing import Any
from urllib import error, parse, request

from orchestron_patch.cli import instruments
from orchestron_patch.cli.errors import PatchCliError
from orchestron_patch.cli.generator import check_sections, check_sockets, number, opcode_params, stem
from orchestron_patch.cli.opcode_ports import INPUTS, PORT_PROFILE
from orchestron_patch.cli.render_audio import RenderClient, RenderError
from orchestron_patch.cli.transfers import copy_response, json_body, save_download
from orchestron_patch.cli.native_graph import (
    change_plan, check_graph_structure, check_metadata, editable_patch, exact_fields, native_definition, native_patch,
)
from orchestron_patch.cli.formula_language import FUNCTIONS, PRECEDENCE, infer_rates, offline_binding_rates, parse_formula

try:
    import yaml
except ImportError:  # pragma: no cover - exercised only in minimal environments
    yaml = None


DEFAULT_API_URL = os.environ.get("ORCHESTRON_API_URL", "http://localhost:8000/api")
SUPPORTED_FAMILIES = {"simple_osc", "subtractive", "fm_pad", "noise_texture"}
SOURCE_OPCODES = {"oscili", "vco2", "foscili", "noise", "pinker"}
INPUT_FORMULAS_LAYOUT_KEY = "input_formulas"
FORMULA_TARGET_KEY_SEPARATOR = "::"
FORMULA_IDENTIFIER_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")
MONO_EFFECT_OUTPUTS = {
    "butterlp": ("asig", "aout"),
    "butterhp": ("asig", "aout"),
    "moogladder": ("ain", "aout"),
    "moogladder2": ("ain", "aout"),
    "diode_ladder": ("ain", "aout"),
    "distort1": ("asig", "aout"),
    "flanger": ("asig", "aout"),
    "reverb2": ("asig", "aout"),
}
OPCODE_PARAM_ALIASES = {
    "oscili": {"table": "ifn"},
    "vco2": {
        "mode": "imode",
        "pulse_width": "kpw",
        "phase": "kphs",
        "sync_shape": "inyx",
    },
    "foscili": {
        "carrier_ratio": "xcar",
        "mod_ratio": "xmod",
        "mod_index": "kndx",
        "table": "ifn",
        "phase": "iphs",
    },
    "noise": {"color": "beta", "seed": "iseed", "skip_init": "iskip"},
    "butterlp": {"cutoff": "xfreq", "skip_init": "iskip"},
    "butterhp": {"cutoff": "xfreq", "skip_init": "iskip"},
    "moogladder": {"cutoff": "kcf", "resonance": "kres"},
    "moogladder2": {"cutoff": "xcf", "resonance": "xres"},
    "diode_ladder": {
        "cutoff": "xcf",
        "resonance": "xk",
        "nonlinear_position": "inlp",
        "saturation": "isaturation",
        "skip_init": "istor",
    },
    "distort1": {
        "pre_gain": "kpregain",
        "post_gain": "kpostgain",
        "shape1": "kshape1",
        "shape2": "kshape2",
        "mode": "imode",
    },
    "flanger": {"delay": "adel", "feedback": "kfeedback", "max_delay": "imaxd"},
    "reverb2": {"time": "krvt", "damping": "khf", "skip_init": "iskip"},
}


@dataclass
class CliContext:
    api_url: str
    json_output: bool
    debug: bool
    timeout: float


class ApiClient(RenderClient):
    def __init__(self, api_url: str, *, timeout: float = 20.0) -> None:
        self.api_url = api_url.rstrip("/")
        self.timeout = timeout

    def get(self, path: str, query: dict[str, str] | None = None) -> Any:
        return self._request("GET", path, query=query)

    def post(self, path: str, payload: Any | None = None) -> Any:
        return self._request("POST", path, payload)

    def put(self, path: str, payload: Any | None = None) -> Any:
        return self._request("PUT", path, payload)

    def delete(self, path: str) -> Any:
        return self._request("DELETE", path)

    def _request(self, method: str, path: str, payload: Any | None = None, query: dict[str, str] | None = None) -> Any:
        data = None
        headers = {"Accept": "application/json"}
        if payload is not None:
            data = json.dumps(payload, ensure_ascii=True).encode("utf-8")
            headers["Content-Type"] = "application/json"
        req = request.Request(self._url(path, query=query), data=data, method=method, headers=headers)
        return self._open(req, operation=f"{method} {path}")

    def _url(self, path: str, query: dict[str, str] | None = None) -> str:
        normalized = path if path.startswith("/") else f"/{path}"
        url = f"{self.api_url}{normalized}"
        if query:
            url = f"{url}?{parse.urlencode(query)}"
        return url

    def export(self, patch, output):
        with json_body(native_definition(patch)) as (data, headers):
            req = request.Request(self._url("/bundles/export/patch"), data=data, method="POST", headers=headers)
            return self._open(req, operation="export instrument", output=output)

    def _open(self, req: request.Request, *, operation: str, output=None) -> Any:
        try:
            with request.urlopen(req, timeout=self.timeout) as response:
                if output is not None:
                    return copy_response(response, output)
                if response.status == 204:
                    return None
                body = response.read().decode("utf-8")
                return json.loads(body) if body else None
        except error.HTTPError as exc:
            backend = _read_backend_error(exc)
            message = _backend_message(backend) or f"Backend rejected {operation} with HTTP {exc.code}."
            raise PatchCliError(
                "backend_http_error",
                message,
                retry=["Inspect the backend diagnostics and adjust the patch spec.", "Run with --debug for raw backend detail."],
                backend=backend,
            ) from exc
        except error.URLError as exc:
            raise PatchCliError(
                "backend_unreachable",
                f"Cannot reach Orchestron backend at {self.api_url}: {exc.reason}",
                retry=["Start the backend, for example with `make run`.", "Pass --api-url if the backend uses a different URL."],
            ) from exc


class GraphBuilder:
    def __init__(self) -> None:
        self.nodes: list[dict[str, Any]] = []
        self.connections: list[dict[str, str]] = []
        self._counts: dict[str, int] = {}

    def add(self, opcode: str, *, node_id: str | None = None, params: dict[str, Any] | None = None, x: int = 0, y: int = 0) -> str:
        if not node_id:
            index = self._counts.get(opcode, 0) + 1
            self._counts[opcode] = index
            node_id = f"{_slug(opcode)}_{index}"
        self.nodes.append(
            {
                "id": node_id,
                "opcode": opcode,
                "params": params or {},
                "position": {"x": x, "y": y},
            }
        )
        return node_id

    def connect(self, source_id: str, source_port: str, target_id: str, target_port: str) -> None:
        self.connections.append(
            {
                "from_node_id": source_id,
                "from_port_id": source_port,
                "to_node_id": target_id,
                "to_port_id": target_port,
            }
        )

    def graph(self) -> dict[str, Any]:
        return {
            "nodes": self.nodes,
            "connections": self.connections,
            "ui_layout": {},
        }


def _read_backend_error(exc: error.HTTPError) -> Any:
    try:
        raw = exc.read().decode("utf-8")
    except Exception:
        return None
    if not raw:
        return None
    try:
        return json.loads(raw)
    except json.JSONDecodeError:
        return raw


def _backend_message(backend: Any) -> str | None:
    if isinstance(backend, dict):
        detail = backend.get("detail")
        if isinstance(detail, str):
            return detail
        if isinstance(detail, dict):
            diagnostics = detail.get("diagnostics")
            if isinstance(diagnostics, list):
                return "; ".join(str(item) for item in diagnostics)
            message = detail.get("message")
            if isinstance(message, str):
                return message
        if isinstance(detail, list):
            return "; ".join(str(item) for item in detail)
    if isinstance(backend, str):
        return backend
    return None


def _slug(value: str) -> str:
    normalized = re.sub(r"[^a-zA-Z0-9]+", "_", value.strip().lower()).strip("_")
    return normalized or "node"


def is_valid_formula_identifier(value: str) -> bool:
    return bool(FORMULA_IDENTIFIER_RE.fullmatch(value))


def formula_target_key(to_node_id: str, to_port_id: str) -> str:
    return f"{to_node_id}{FORMULA_TARGET_KEY_SEPARATOR}{to_port_id}"


def parse_port_ref(value: Any, *, field: str) -> tuple[str, str]:
    if not isinstance(value, str):
        raise PatchCliError("invalid_formula_ref", f"{field} must be a NODE.PORT string.", path=field)
    text = value.strip()
    if FORMULA_TARGET_KEY_SEPARATOR in text:
        node_id, port_id = text.split(FORMULA_TARGET_KEY_SEPARATOR, 1)
    elif "." in text:
        node_id, port_id = text.rsplit(".", 1)
    else:
        raise PatchCliError(
            "invalid_formula_ref",
            f"{field} must use NODE.PORT or NODE::PORT syntax.",
            path=field,
            retry=["Example: target: fm_a_foscili.xamp"],
        )
    node_id = node_id.strip()
    port_id = port_id.strip()
    if not node_id or not port_id:
        raise PatchCliError("invalid_formula_ref", f"{field} must include both node ID and port ID.", path=field)
    return node_id, port_id


def validate_formula_expression(expression: str, bindings: list[dict[str, str]], *, field: str = "expression") -> None:
    rates = offline_binding_rates(bindings)
    try:
        infer_rates(parse_formula(expression), rates)
    except (ValueError, RecursionError) as exc:
        raise PatchCliError(
            "invalid_formula", str(exc), path=field,
            retry=[f"Check the expression and connected tokens: {', '.join(rates)}. Functions: {', '.join(sorted(FUNCTIONS))}."],
        ) from exc


def normalize_formula_specs(raw_formulas: Any) -> list[dict[str, Any]]:
    if raw_formulas is None:
        return []
    normalized: list[dict[str, Any]] = []
    if isinstance(raw_formulas, dict):
        for target, raw_config in raw_formulas.items():
            if isinstance(raw_config, str):
                normalized.append({"target": str(target), "expression": raw_config, "inputs": []})
            elif isinstance(raw_config, dict):
                exact_fields(raw_config, {"expression", "inputs"}, f"formulas.{target}")
                normalized.append({"target": str(target), **raw_config})
            else:
                raise PatchCliError("invalid_formulas", "Formula map values must be strings or mappings.", path=f"formulas.{target}")
        return normalized
    if isinstance(raw_formulas, list):
        for index, entry in enumerate(raw_formulas):
            if not isinstance(entry, dict):
                raise PatchCliError("invalid_formulas", "Each formula entry must be a mapping/object.", path=f"formulas[{index}]")
            normalized.append(entry)
        return normalized
    raise PatchCliError("invalid_formulas", "formulas must be a list or mapping when provided.", path="formulas")


def normalize_formula_input(raw_input: Any, *, field: str) -> dict[str, str]:
    if isinstance(raw_input, str):
        if "=" not in raw_input:
            raise PatchCliError(
                "invalid_formula_input",
                f"{field} must use TOKEN=NODE.PORT syntax.",
                path=field,
                retry=["Example: in1=fm_a_foscili.asig"],
            )
        token, source = raw_input.split("=", 1)
        from_node_id, from_port_id = parse_port_ref(source, field=f"{field}.source")
    elif isinstance(raw_input, dict):
        exact_fields(raw_input, {"token", "source"} if "source" in raw_input
                     else {"token", "from_node_id", "from_port_id"}, field)
        token = raw_input.get("token")
        if not isinstance(token, str):
            raise PatchCliError("invalid_formula_input", f"{field}.token must be a string.", path=f"{field}.token")
        if "source" in raw_input:
            from_node_id, from_port_id = parse_port_ref(raw_input["source"], field=f"{field}.source")
        else:
            from_node_id = raw_input.get("from_node_id")
            from_port_id = raw_input.get("from_port_id")
            if not isinstance(from_node_id, str) or not isinstance(from_port_id, str):
                raise PatchCliError(
                    "invalid_formula_input",
                    f"{field} must include source or from_node_id/from_port_id.",
                    path=field,
                )
            from_node_id = from_node_id.strip()
            from_port_id = from_port_id.strip()
    else:
        raise PatchCliError("invalid_formula_input", f"{field} must be a string or mapping.", path=field)

    token = token.strip()
    if not is_valid_formula_identifier(token):
        raise PatchCliError(
            "invalid_formula_input",
            f"{field}.token '{token}' is not a valid formula identifier.",
            path=f"{field}.token",
            retry=["Use identifiers such as in1, in2, dry, wet, or mod_a."],
        )
    if not from_node_id or not from_port_id:
        raise PatchCliError("invalid_formula_input", f"{field} source must include node and port IDs.", path=field)
    return {"token": token, "from_node_id": from_node_id, "from_port_id": from_port_id}


def inbound_connections_for_target(graph: dict[str, Any], target_node_id: str, target_port_id: str) -> list[dict[str, str]]:
    return [
        connection
        for connection in graph.get("connections", [])
        if isinstance(connection, dict)
        and connection.get("to_node_id") == target_node_id
        and connection.get("to_port_id") == target_port_id
        and isinstance(connection.get("from_node_id"), str)
        and isinstance(connection.get("from_port_id"), str)
    ]


def auto_formula_bindings(inbound_connections: list[dict[str, str]]) -> list[dict[str, str]]:
    bindings: list[dict[str, str]] = []
    seen_sources: set[tuple[str, str]] = set()
    for connection in inbound_connections:
        source = (connection["from_node_id"], connection["from_port_id"])
        if source in seen_sources:
            continue
        seen_sources.add(source)
        bindings.append({"token": f"in{len(bindings) + 1}", "from_node_id": source[0], "from_port_id": source[1]})
    return bindings


def normalize_formula_bindings(
    graph: dict[str, Any],
    raw_inputs: Any,
    *,
    target_node_id: str,
    target_port_id: str,
    field: str,
) -> list[dict[str, str]]:
    inbound = inbound_connections_for_target(graph, target_node_id, target_port_id)
    inbound_sources = {(connection["from_node_id"], connection["from_port_id"]) for connection in inbound}
    if raw_inputs is None:
        return auto_formula_bindings(inbound)
    if not isinstance(raw_inputs, list):
        raise PatchCliError("invalid_formula_input", f"{field} must be a list when provided.", path=field)
    bindings: list[dict[str, str]] = []
    seen_tokens: set[str] = set()
    seen_sources: set[tuple[str, str]] = set()
    for index, raw_input in enumerate(raw_inputs):
        binding = normalize_formula_input(raw_input, field=f"{field}[{index}]")
        source = (binding["from_node_id"], binding["from_port_id"])
        if binding["token"] in seen_tokens:
            raise PatchCliError("duplicate_formula_token", f"Formula token '{binding['token']}' is used more than once.", path=f"{field}[{index}]")
        if source in seen_sources:
            raise PatchCliError("duplicate_formula_source", f"Formula source '{source[0]}.{source[1]}' is used more than once.", path=f"{field}[{index}]")
        if source not in inbound_sources:
            raise PatchCliError(
                "formula_source_not_connected",
                f"Formula source '{source[0]}.{source[1]}' is not connected to target '{target_node_id}.{target_port_id}'.",
                path=f"{field}[{index}]",
                retry=["Use a source that is already connected to the target input, or add that connection to the generated graph first."],
            )
        seen_tokens.add(binding["token"])
        seen_sources.add(source)
        bindings.append(binding)
    return bindings


def apply_input_formulas(graph: dict[str, Any], raw_formulas: Any) -> dict[str, Any]:
    formulas = normalize_formula_specs(raw_formulas)
    if not formulas:
        return graph
    next_graph = {
        **graph,
        "ui_layout": dict(graph.get("ui_layout") if isinstance(graph.get("ui_layout"), dict) else {}),
    }
    nodes_by_id = {
        str(node.get("id")): node
        for node in next_graph.get("nodes", [])
        if isinstance(node, dict) and isinstance(node.get("id"), str)
    }
    previous = next_graph["ui_layout"].get(INPUT_FORMULAS_LAYOUT_KEY, {})
    if not isinstance(previous, dict):
        raise PatchCliError("invalid_formulas", "Existing input_formulas must be a map.")
    formula_map = dict(previous)
    seen_targets = set()
    for index, formula in enumerate(formulas):
        field = f"formulas[{index}]"
        exact_fields(formula, {"target", "expression", "inputs"}, field)
        target_node_id, target_port_id = parse_port_ref(formula.get("target"), field=f"{field}.target")
        target = formula_target_key(target_node_id, target_port_id)
        if target in seen_targets:
            raise PatchCliError("invalid_formulas", f"Duplicate formula for '{target}'.", path=field)
        seen_targets.add(target)
        target_node = nodes_by_id.get(target_node_id)
        if not target_node:
            raise PatchCliError(
                "formula_target_not_found",
                f"Formula target node '{target_node_id}' does not exist in the generated graph.",
                path=f"{field}.target",
                retry=["Render the graph and use one of graph.nodes[].id."],
            )
        opcode = str(target_node.get("opcode", ""))
        known_inputs = INPUTS.get(opcode)
        if known_inputs is not None and target_port_id not in known_inputs:
            raise PatchCliError(
                "formula_target_input_not_found",
                f"Formula target '{target_node_id}.{target_port_id}' is not an input on opcode '{opcode}'.",
                path=f"{field}.target",
                retry=[f"Use one of: {', '.join(sorted(known_inputs))}." if known_inputs else "Choose a node with input ports."],
            )
        expression = formula.get("expression")
        if not isinstance(expression, str):
            raise PatchCliError("invalid_formula", f"{field}.expression must be a string.", path=f"{field}.expression")
        bindings = normalize_formula_bindings(
            next_graph,
            formula.get("inputs"),
            target_node_id=target_node_id,
            target_port_id=target_port_id,
            field=f"{field}.inputs",
        )
        validate_formula_expression(expression, bindings, field=f"{field}.expression")
        formula_map[target] = {
            "expression": expression.strip(),
            "inputs": bindings,
        }
    next_graph["ui_layout"][INPUT_FORMULAS_LAYOUT_KEY] = formula_map
    return next_graph


def unique_mapping(items):
    result = {}
    for key, value in items:
        if not isinstance(key, str) or key in result:
            raise PatchCliError("invalid_field", f"Expected a unique string field, got {key!r}.")
        result[key] = value
    return result


def load_spec(path: Path) -> dict[str, Any]:
    try:
        text = path.read_text(encoding="utf-8")
    except OSError as exc:
        raise PatchCliError("spec_read_failed", f"Cannot read spec file '{path}': {exc}") from exc
    try:
        if path.suffix.lower() == ".json":
            loaded = json.loads(text, object_pairs_hook=unique_mapping)
        else:
            if yaml is None:
                raise PatchCliError(
                    "yaml_unavailable",
                    "PyYAML is not installed; use a .json spec or install the skill project dependencies.",
                    retry=["Run with `uv run --project integrations/skills/orchestron-patch-creator ...`."],
                )
            class UniqueLoader(yaml.SafeLoader):
                def construct_mapping(self, node, deep=False):
                    self.flatten_mapping(node)
                    return unique_mapping(self.construct_pairs(node, deep=deep))

            loaded = yaml.load(text, Loader=UniqueLoader)
    except PatchCliError:
        raise
    except Exception as exc:
        raise PatchCliError("spec_parse_failed", f"Cannot parse spec file '{path}': {exc}") from exc
    if not isinstance(loaded, dict):
        raise PatchCliError("invalid_spec", "Patch spec must be a mapping/object at the top level.")
    return loaded


def default_layers_for_family(family: str) -> list[dict[str, Any]]:
    if family == "fm_pad":
        return [
            {"id": "fm_a", "opcode": "foscili", "gain": 0.55, "carrier_ratio": 1, "mod_ratio": 2, "mod_index": 1.6, "table": 1},
            {"id": "fm_b", "opcode": "foscili", "gain": 0.35, "carrier_ratio": 1, "mod_ratio": 3.01, "mod_index": 0.8, "table": 1},
        ]
    if family == "noise_texture":
        return [{"id": "noise", "opcode": "noise", "gain": 0.35, "color": 0.2}]
    if family == "subtractive":
        return [{"id": "osc", "opcode": "vco2", "gain": 0.45, "mode": 0, "pulse_width": 0.5}]
    return [{"id": "osc", "opcode": "oscili", "gain": 0.45, "table": 1}]


def validate_spec(spec: dict[str, Any]) -> dict[str, Any]:
    if not isinstance(spec, dict) or set(spec) & {"sourcePatchId", "graph", "nodes", "connections", "instrumentType"}:
        raise PatchCliError("wrong_patch_format", "Generator input cannot contain a native graph. Use patch import or patch update --native.")
    exact_fields(spec, {"name", "description", "family", "is_template", "instrument_type", "schema_version",
                        "envelope", "layers", "effects", "output", "formulas", "performance_controllers"}, "spec")
    if not (spec.get("family") or spec.get("layers") or spec.get("performance_controllers")):
        raise PatchCliError("empty_spec", "Specify a generator family, source layers or performance controllers.")
    check_metadata({"name": "Agent Patch", **spec})
    check_sections(spec)
    if spec.get("instrument_type") == "continuous":
        raise PatchCliError("invalid_activation", "The MIDI generator requires note activation. Use a native graph for Continuous.")
    family = spec.get("family", "simple_osc")
    if not isinstance(family, str) or family not in SUPPORTED_FAMILIES:
        raise PatchCliError(
            "unsupported_family",
            f"Unsupported patch family '{family}'.",
            retry=[f"Use one of: {', '.join(sorted(SUPPORTED_FAMILIES))}."],
            path="family",
        )
    layers = spec.get("layers")
    if layers is None:
        layers = default_layers_for_family(family)
    if not isinstance(layers, list) or not layers:
        raise PatchCliError("invalid_layers", "Patch spec requires a non-empty layers list.", path="layers")
    for index, layer in enumerate(layers):
        if not isinstance(layer, dict):
            raise PatchCliError("invalid_layer", "Each layer must be a mapping/object.", path=f"layers[{index}]")
        opcode = layer.get("opcode", "")
        if not isinstance(opcode, str) or opcode not in SOURCE_OPCODES:
            raise PatchCliError(
                "unsupported_source_opcode",
                f"Layer {index + 1} uses unsupported source opcode '{opcode}'.",
                retry=[f"Use one of: {', '.join(sorted(SOURCE_OPCODES))}."],
                path=f"layers[{index}].opcode",
            )
    effects = spec.get("effects", [])
    if not isinstance(effects, list):
        raise PatchCliError("invalid_effects", "effects must be a list when provided.", path="effects")
    for index, effect in enumerate(effects):
        if not isinstance(effect, dict):
            raise PatchCliError("invalid_effect", "Each effect must be a mapping/object.", path=f"effects[{index}]")
        opcode = effect.get("opcode", "")
        if not isinstance(opcode, str) or opcode not in MONO_EFFECT_OUTPUTS:
            raise PatchCliError(
                "unsupported_effect_opcode",
                f"Effect {index + 1} uses unsupported effect opcode '{opcode}'.",
                retry=[f"Use one of: {', '.join(sorted(MONO_EFFECT_OUTPUTS))}."],
                path=f"effects[{index}].opcode",
            )
    return {**spec, "family": family, "layers": layers, "effects": effects}


def build_patch_payload(
    spec: dict[str, Any],
    *,
    name: str | None = None,
    description: str | None = None,
    is_template: bool | None = None,
) -> dict[str, Any]:
    spec = validate_spec(spec)
    builder = GraphBuilder()
    y = 60

    cps = builder.add("cpsmidi", node_id="pitch_cpsmidi", x=40, y=40)
    amp_scale = add_const_i(builder, "velocity_scale_const", 1.0, x=40, y=130)
    amp = builder.add("ampmidi", node_id="velocity_ampmidi", x=250, y=150)
    builder.connect(amp_scale, "iout", amp, "iscal")

    envelope = dict(spec.get("envelope") or {})
    env_attack = add_const_i(builder, "env_attack_const", envelope.get("attack", 0.01), x=40, y=260)
    env_decay = add_const_i(builder, "env_decay_const", envelope.get("decay", 0.2), x=40, y=320)
    env_sustain = add_const_i(builder, "env_sustain_const", envelope.get("sustain", 0.7), x=40, y=380)
    env_release = add_const_i(builder, "env_release_const", envelope.get("release", 0.25), x=40, y=440)
    env = builder.add("madsr", node_id="amp_madsr", x=250, y=340)
    builder.connect(env_attack, "iout", env, "iatt")
    builder.connect(env_decay, "iout", env, "idec")
    builder.connect(env_sustain, "iout", env, "islev")
    builder.connect(env_release, "iout", env, "irel")
    if envelope.get("delay") is not None:
        env_delay = add_const_i(builder, "env_delay_const", envelope.get("delay"), x=40, y=500)
        builder.connect(env_delay, "iout", env, "idel")
    if envelope.get("release_time") is not None:
        env_release_time = add_const_i(
            builder,
            "env_release_time_const",
            envelope.get("release_time"),
            x=40,
            y=560,
        )
        builder.connect(env_release_time, "iout", env, "ireltim")

    amp_env = builder.add("k_mul", node_id="amp_velocity_envelope", x=460, y=240)
    builder.connect(amp, "iamp", amp_env, "a")
    builder.connect(env, "kenv", amp_env, "b")

    layer_outputs: list[tuple[str, str]] = []
    used_ids = set()
    for index, layer in enumerate(spec["layers"]):
        path = f"layers[{index}]"
        layer_id = stem(layer, layer["opcode"], used_ids, path + ".id")
        layer_gain = number(layer.get("gain", 1), path + ".gain", 0)
        layer_amp = amp_env
        if layer_gain != 1:
            gain = builder.add("const_k", node_id=f"{layer_id}_gain", params={"value": layer_gain}, x=250, y=y + 90)
            scaled = builder.add("k_mul", node_id=f"{layer_id}_amp", x=430, y=y + 60)
            builder.connect(amp_env, "kout", scaled, "a")
            builder.connect(gain, "kout", scaled, "b")
            layer_amp = scaled

        opcode = str(layer["opcode"])
        source = builder.add(opcode, node_id=f"{layer_id}_{opcode}",
                             params=opcode_params(layer, OPCODE_PARAM_ALIASES.get(opcode, {}), path, layer=True),
                             x=620, y=y)
        output_override = connect_source_inputs(builder, opcode=opcode, source_id=source, amp_id=layer_amp, cps_id=cps)
        layer_outputs.append(output_override or (source, source_output_port(opcode)))
        y += 150

    signal_node, signal_port = mix_layers(builder, layer_outputs, start_x=820, start_y=90)
    for index, effect in enumerate(spec["effects"]):
        opcode = str(effect["opcode"])
        input_port, output_port = MONO_EFFECT_OUTPUTS[opcode]
        path = f"effects[{index}]"
        name_stem = stem(effect, f"effect_{index + 1}", used_ids, path + ".id")
        effect_id = builder.add(opcode, node_id=f"{name_stem}_{opcode}",
                                params=opcode_params(effect, OPCODE_PARAM_ALIASES.get(opcode, {}), path),
                                x=1040 + index * 190, y=130)
        builder.connect(signal_node, signal_port, effect_id, input_port)
        signal_node, signal_port = effect_id, output_port

    output = dict(spec.get("output") or {})
    pan = builder.add("pan2", node_id="output_pan2", params={"xp": output.get("pan", 0.5), "imode": output.get("mode", 0)}, x=1300, y=130)
    builder.connect(signal_node, signal_port, pan, "asig")
    for index, side in enumerate(("left", "right")):
        outlet = builder.add("outleta", node_id=f"output_{side}", params={"sname": side}, x=1500, y=130 + index * 180)
        builder.connect(pan, f"a{side}", outlet, "asignal")

    graph = builder.graph()
    # Stereo Output is an editor block backed by ordinary named outlet nodes.
    # The catalog's __stereo_output creation command must never be serialized.
    graph["audio_interface"] = {
        "role": "instrument",
        "groups": [{
            "id": "main-output",
            "name": "Stereo Output",
            "direction": "output",
            "layout": "stereo",
            "ports": ["left", "right"],
            "purpose": "main",
        }],
        "mainOutput": "main-output",
        "guided": True,
    }
    graph["ui_layout"]["audio_blocks"] = {"main-output": True}
    graph = apply_performance_controllers(graph, spec.get("performance_controllers"))
    graph = apply_input_formulas(graph, spec.get("formulas"))

    payload = {
        "name": name or str(spec.get("name") or "Agent Patch"),
        "description": description if description is not None else str(spec.get("description") or ""),
        "is_template": spec.get("is_template", False) if is_template is None else is_template,
        "schema_version": spec.get("schema_version", 1),
        **({"instrument_type": spec["instrument_type"], "always_on": False} if "instrument_type" in spec else {}),
        "graph": graph,
    }
    check_metadata(payload)
    validate_graph_invariants(payload["graph"])
    return payload


def performance_controller_params(raw: dict[str, Any]) -> dict[str, Any]:
    controller_type = raw.get("controller_type", "float")
    if controller_type not in ("float", "integer", "bool"):
        raise PatchCliError("invalid_performance_controller", "Use float, integer or bool controller_type.")
    params = {"controller_type": controller_type, "min": 0, "max": 1,
              "default": 0.5 if controller_type == "float" else 0, "scale": "linear", "label": "Parameter", **raw}
    group = params.get("controller_group", "")
    if not isinstance(group, str) or len(group.strip()) > 128:
        raise PatchCliError("invalid_performance_controller", "Controller group must be a string of at most 128 characters.")
    params["controller_group"] = group.strip()
    numbers = [params[key] for key in ("min", "max", "default")]
    if not all(type(value) in (int, float) and abs(value) <= sys.float_info.max and math.isfinite(value) for value in numbers):
        raise PatchCliError("invalid_performance_controller", "Minimum, maximum and default must be finite numbers.")
    if controller_type != "float" and params["scale"] != "linear":
        raise PatchCliError("invalid_performance_controller", "Integer and bool controllers require linear scale.")
    if controller_type == "integer" and not all(value == int(value) and abs(value) <= 2**53 - 1 for value in numbers):
        raise PatchCliError("invalid_performance_controller", "Integer controller minimum, maximum and default must be safe integers.")
    if controller_type == "bool" and (params["min"] != 0 or params["max"] != 1 or params["default"] not in (0, 1)):
        raise PatchCliError("invalid_performance_controller", "Bool requires minimum 0, maximum 1 and default 0 or 1.")
    if not params["min"] < params["max"] or not params["min"] <= params["default"] <= params["max"]:
        raise PatchCliError("invalid_performance_controller", "Require min < max and default within the range.")
    if params["scale"] not in ("linear", "logarithmic") or (params["scale"] == "logarithmic" and params["min"] <= 0):
        raise PatchCliError("invalid_performance_controller", "Use linear or logarithmic scale; logarithmic minimum must be positive.")
    if not isinstance(params["label"], str) or not params["label"].strip() or len(params["label"]) > 128:
        raise PatchCliError("invalid_performance_controller", "Controller label must contain 1–128 characters.")
    return params


def apply_performance_controllers(graph: dict[str, Any], definitions: Any) -> dict[str, Any]:
    if definitions is None:
        return graph
    if not isinstance(definitions, list):
        raise PatchCliError("invalid_performance_controller", "performance_controllers must be a list.")
    graph = copy.deepcopy(graph)
    nodes_by_id = {node["id"]: node for node in graph["nodes"]}
    targets = set()
    for index, definition in enumerate(definitions):
        if not isinstance(definition, dict) or set(definition) - {"id", "target", "controller_type", "min", "max", "default", "scale", "label", "controller_group"}:
            raise PatchCliError("invalid_performance_controller", "Use id, target, controller_type, min, max, default, scale, label and controller_group fields.")
        node_id = definition.get("id")
        if not isinstance(node_id, str) or not node_id.strip() or node_id in nodes_by_id:
            raise PatchCliError("invalid_performance_controller", "Each controller needs a unique, nonempty node id.")
        target = parse_port_ref(definition.get("target"), field=f"performance_controllers[{index}].target")
        if target[0] not in nodes_by_id or target in targets:
            raise PatchCliError("invalid_performance_controller", "Controller target must exist and be assigned only once.")
        current = next((c for c in graph["connections"] if (c["to_node_id"], c["to_port_id"]) == target), None)
        if current and nodes_by_id[target[0]]["opcode"] != "madsr":
            raise PatchCliError("invalid_performance_controller", "The generator owns that connection. Use a native graph.")
        targets.add(target)
        params = performance_controller_params({key: value for key, value in definition.items() if key not in ("id", "target")})
        node = {"id": node_id, "opcode": "perf_controller", "params": params, "position": {"x": 40 + index * 260, "y": 650}}
        graph["nodes"].insert(len(graph["nodes"]) - 2, node)
        nodes_by_id[node_id] = node
        graph["connections"] = [c for c in graph["connections"] if (c["to_node_id"], c["to_port_id"]) != target]
        if current:
            # Each generator envelope constant has exactly one consumer.
            graph["nodes"].remove(nodes_by_id.pop(current["from_node_id"]))
        nodes_by_id[target[0]].get("params", {}).pop(target[1], None)
        graph["connections"].append({"from_node_id": node_id, "from_port_id": "iout", "to_node_id": target[0], "to_port_id": target[1]})
    return graph


def add_const_i(builder: GraphBuilder, node_id: str, value: float, *, x: int, y: int) -> str:
    return builder.add("const_i", node_id=node_id, params={"value": value}, x=x, y=y)


def connect_source_inputs(builder: GraphBuilder, *, opcode: str, source_id: str, amp_id: str, cps_id: str) -> tuple[str, str] | None:
    if opcode == "foscili":
        builder.connect(amp_id, "kout", source_id, "xamp")
        builder.connect(cps_id, "kfreq", source_id, "kcps")
        return None
    if opcode == "oscili":
        builder.connect(amp_id, "kout", source_id, "amp")
        builder.connect(cps_id, "kfreq", source_id, "freq")
        return None
    if opcode == "vco2":
        builder.connect(amp_id, "kout", source_id, "kamp")
        builder.connect(cps_id, "kfreq", source_id, "kcps")
        return None
    if opcode == "noise":
        builder.connect(amp_id, "kout", source_id, "amp")
        return None
    if opcode == "pinker":
        amp_audio = builder.add("k_to_a", node_id=f"{source_id}_amp_audio", x=760, y=300)
        scaled = builder.add("a_mul", node_id=f"{source_id}_scaled", x=820, y=300)
        builder.connect(amp_id, "kout", amp_audio, "kin")
        builder.connect(source_id, "aout", scaled, "a")
        builder.connect(amp_audio, "aout", scaled, "b")
        return (scaled, "aout")
    return None


def source_output_port(opcode: str) -> str:
    if opcode == "pinker":
        return "aout"
    if opcode == "noise":
        return "aout"
    return "asig"


def mix_layers(builder: GraphBuilder, outputs: list[tuple[str, str]], *, start_x: int, start_y: int) -> tuple[str, str]:
    if not outputs:
        raise PatchCliError("empty_signal_path", "No source layers were generated.")
    current_node, current_port = outputs[0]
    for index, (node_id, port_id) in enumerate(outputs[1:], start=1):
        mixer = builder.add("mix2", node_id=f"layer_mix_{index}", x=start_x + index * 150, y=start_y + index * 40)
        builder.connect(current_node, current_port, mixer, "a")
        builder.connect(node_id, port_id, mixer, "b")
        current_node, current_port = mixer, "aout"
    return current_node, current_port


def validate_graph_invariants(graph: dict[str, Any]) -> None:
    nodes = graph.get("nodes")
    connections = graph.get("connections")
    if not isinstance(nodes, list) or not nodes:
        raise PatchCliError("invalid_graph", "Generated graph has no nodes.")
    if not isinstance(connections, list):
        raise PatchCliError("invalid_graph", "Generated graph connections are missing.")
    required_opcodes = {"cpsmidi", "ampmidi", "madsr"}
    present = {str(node.get("opcode")) for node in nodes}
    missing = sorted(required_opcodes - present)
    if missing:
        raise PatchCliError("invalid_graph", f"Generated graph is missing required opcodes: {', '.join(missing)}.")
    check_graph_structure(graph)
    validate_stereo_output(graph)
    check_sockets(graph)
    legato_nodes = [node for node in nodes if node.get("opcode") == "midi_legato"]
    branch_members = {member for block in (graph.get("control_flow") or {}).values()
                      for case in block.get("cases", []) for member in case.get("node_ids", [])}
    if len(legato_nodes) > 1 or any(node["id"] in branch_members for node in legato_nodes):
        raise PatchCliError("invalid_graph", "Use exactly one midi_legato node, in the main graph.")
    if any(edge.get("to_node_id") == node["id"] for node in legato_nodes for edge in connections):
        raise PatchCliError("invalid_graph", "midi_legato has no input sockets.")
    for node in nodes:
        if node.get("opcode") == "perf_controller":
            performance_controller_params(node.get("params") or {})
            if any(connection.get("to_node_id") == node["id"] for connection in connections):
                raise PatchCliError("invalid_graph", "perf_controller has fixed configuration fields and no input sockets.")
    require_const_i_connection(
        nodes,
        connections,
        target_node_id="velocity_ampmidi",
        target_port_id="iscal",
        expected_value=1.0,
        label="ampmidi Scale",
    )
    for target_port_id, label in (
        ("iatt", "madsr Attack"),
        ("idec", "madsr Decay"),
        ("islev", "madsr Sustain"),
        ("irel", "madsr Release"),
    ):
        require_const_i_connection(
            nodes,
            connections,
            target_node_id="amp_madsr",
            target_port_id=target_port_id,
            expected_value=None,
            label=label,
            allow_performance_controller=True,
        )


def validate_stereo_output(graph: dict[str, Any]) -> None:
    nodes = graph["nodes"]
    connections = graph["connections"]
    if any(node.get("opcode") in {"outs", "__stereo_output"} for node in nodes):
        raise PatchCliError("invalid_graph", "Generated graphs must use a mapped Stereo Output block, not direct outs or a serialized __stereo_output node.")
    interface = graph.get("audio_interface") or {}
    groups = interface.get("groups") or []
    if len(groups) != 1:
        raise PatchCliError("invalid_graph", "Generated graph must contain exactly one Stereo Output mapping.")
    group = groups[0]
    ports = group.get("ports")
    if (
        not group.get("id")
        or interface.get("mainOutput") != group["id"]
        or group.get("direction") != "output"
        or group.get("layout") != "stereo"
        or ports != ["left", "right"]
    ):
        raise PatchCliError("invalid_graph", "Stereo Output must be the main stereo mapping with ordered left/right ports.")
    outlets = [node for node in nodes if node.get("opcode") == "outleta"]
    if len(outlets) != 2 or nodes[-2:] != outlets:
        raise PatchCliError("invalid_graph", "The final two graph nodes must be the Stereo Output outlet pair.")
    formulas = (graph.get("ui_layout") or {}).get(INPUT_FORMULAS_LAYOUT_KEY) or {}
    for outlet, port in zip(outlets, ports):
        outlet_id = outlet["id"]
        if (outlet.get("params") or {}).get("sname") != port or f"{outlet_id}::sname" in formulas:
            raise PatchCliError("invalid_graph", "Stereo Output channel names must be literal values matching the mapping.")
        target_ports = {item["to_port_id"] for item in connections if item["to_node_id"] == outlet_id}
        if target_ports != {"asignal"}:
            raise PatchCliError("invalid_graph", "Both Stereo Output audio inputs must be connected, with channel names stored directly in params.sname.")
        if any(item["from_node_id"] == outlet_id for item in connections):
            raise PatchCliError("invalid_graph", "Stereo Output must not feed downstream nodes.")


def require_const_i_connection(
    nodes: list[dict[str, Any]],
    connections: list[dict[str, str]],
    *,
    target_node_id: str,
    target_port_id: str,
    expected_value: float | None,
    label: str,
    allow_performance_controller: bool = False,
) -> None:
    nodes_by_id = {str(node.get("id")): node for node in nodes}
    inbound = [
        connection
        for connection in connections
        if connection.get("to_node_id") == target_node_id and connection.get("to_port_id") == target_port_id
    ]
    allowed = {"const_i", "perf_controller"} if allow_performance_controller else {"const_i"}
    source_description = "const_i.iout or perf_controller.iout" if allow_performance_controller else "const_i.iout"
    if len(inbound) != 1:
        raise PatchCliError("invalid_graph", f"{label} must have exactly one I-rate source connection.")
    source = nodes_by_id.get(inbound[0].get("from_node_id", ""))
    if not source or source.get("opcode") not in allowed or inbound[0].get("from_port_id") != "iout":
        raise PatchCliError("invalid_graph", f"{label} must be connected from {source_description}.")
    if expected_value is not None:
        actual = number((source.get("params") or {}).get("value"), label)
        if actual != expected_value:
            raise PatchCliError("invalid_graph", f"{label} const_i value must be {expected_value}.")


def patch_name_from_spec(spec: dict[str, Any], override: str | None = None) -> str:
    if override:
        return override
    name = str(spec.get("name") or "").strip()
    return name or "Agent Patch"


def print_payload(payload: Any, ctx: CliContext) -> None:
    if ctx.json_output:
        print(json.dumps({"ok": True, "data": payload}, indent=2, sort_keys=True))
        return
    if isinstance(payload, str):
        print(payload)
    else:
        print(json.dumps(payload, indent=2, sort_keys=True))


def output_error(error_value: PatchCliError, ctx: CliContext) -> None:
    if ctx.json_output:
        print(json.dumps(error_value.to_json(debug=ctx.debug), indent=2, sort_keys=True), file=sys.stderr)
        return
    print(f"error: {error_value.message}", file=sys.stderr)
    for hint in error_value.retry:
        print(f"retry: {hint}", file=sys.stderr)
    if ctx.debug and error_value.backend is not None:
        print(json.dumps(error_value.backend, indent=2, sort_keys=True), file=sys.stderr)


def command_health(args: argparse.Namespace, ctx: CliContext) -> None:
    print_payload(ApiClient(ctx.api_url, timeout=ctx.timeout).get("/health"), ctx)


def command_opcodes_list(args: argparse.Namespace, ctx: CliContext) -> None:
    query = {"category": args.category} if args.category else None
    print_payload(ApiClient(ctx.api_url, timeout=ctx.timeout).get("/opcodes", query=query), ctx)


def command_opcodes_get(args: argparse.Namespace, ctx: CliContext) -> None:
    print_payload(ApiClient(ctx.api_url, timeout=ctx.timeout).get(f"/opcodes/{parse.quote(args.name)}"), ctx)


def generator_profile() -> dict:
    return {
        "families": sorted(SUPPORTED_FAMILIES),
        "source_opcodes": sorted(SOURCE_OPCODES),
        "effect_opcodes": sorted(MONO_EFFECT_OUTPUTS),
    }


def command_templates_list(args: argparse.Namespace, ctx: CliContext) -> None:
    print_payload(generator_profile(), ctx)


def command_capabilities(args: argparse.Namespace, ctx: CliContext) -> None:
    from orchestron_patch.cli.command_inventory import commands

    backend = {"status": "unknown"}
    if not args.offline:
        try:
            catalog = ApiClient(ctx.api_url, timeout=ctx.timeout).get("/opcodes")
            backend = {"status": "verified", "catalogSize": len(catalog)}
        except PatchCliError as exc:
            backend["reason"] = exc.message
    print_payload({
        "client": {
            "version": "0.2.0", "commandPaths": list(commands(build_parser())),
            "generator": generator_profile(), "offlinePortProfile": PORT_PROFILE,
        },
        "backend": backend,
    }, ctx)


def command_spec_validate(args: argparse.Namespace, ctx: CliContext) -> None:
    spec = load_spec(Path(args.spec))
    payload = build_patch_payload(spec, name=args.name, description=args.description, is_template=args.template)
    if args.online:
        compile_payload_preflight(ApiClient(ctx.api_url, timeout=ctx.timeout), payload)
    print_payload(
        {
            "name": payload["name"],
            "family": spec.get("family", "simple_osc"),
            "offline_port_profile": PORT_PROFILE,
            "server_compiled": args.online,
            "node_count": len(payload["graph"]["nodes"]),
            "connection_count": len(payload["graph"]["connections"]),
            "formula_count": len((payload["graph"].get("ui_layout", {}).get(INPUT_FORMULAS_LAYOUT_KEY, {}) or {})),
            "last_opcode": payload["graph"]["nodes"][-1]["opcode"],
        },
        ctx,
    )


def command_graph_render(args: argparse.Namespace, ctx: CliContext) -> None:
    spec = load_spec(Path(args.spec))
    payload = build_patch_payload(spec, name=args.name, description=args.description, is_template=args.template)
    graph = payload["graph"]
    if args.out:
        Path(args.out).write_text(json.dumps(graph, indent=2, sort_keys=True) + "\n", encoding="utf-8")
        print_payload({"path": args.out, "node_count": len(graph["nodes"]), "connection_count": len(graph["connections"])}, ctx)
        return
    print_payload(graph, ctx)


def command_patch_list(args: argparse.Namespace, ctx: CliContext) -> None:
    print_payload(ApiClient(ctx.api_url, timeout=ctx.timeout).get("/patches"), ctx)


def command_patch_get(args: argparse.Namespace, ctx: CliContext) -> None:
    patch = ApiClient(ctx.api_url, timeout=ctx.timeout).get("/patches/" + parse.quote(args.patch_id, safe=""))
    if not args.out:
        print_payload(patch, ctx)
        return
    try:
        with Path(args.out).open("x", encoding="utf-8") as stream:
            json.dump(native_definition(patch), stream, ensure_ascii=False, indent=2, allow_nan=False)
            stream.write("\n")
    except OSError as exc:
        raise PatchCliError("write_failed", str(exc), path=args.out) from exc
    print_payload({"path": args.out, "sourcePatchId": patch["id"], "updated_at": patch["updated_at"]}, ctx)


def command_patch_export(args: argparse.Namespace, ctx: CliContext) -> None:
    client = ApiClient(ctx.api_url, timeout=ctx.timeout)
    patch = client.get("/patches/" + parse.quote(args.patch_id, safe=""))
    try:
        artifact = save_download(Path(args.out).expanduser(), lambda stream: client.export(patch, stream),
                                 native_member="instrument.orch.instrument.json")
    except (ValueError, OSError) as exc:
        raise PatchCliError("export_failed", str(exc), path=args.out) from exc
    print_payload({**artifact, "sourcePatchId": patch["id"]}, ctx)


def command_patch_create(args: argparse.Namespace, ctx: CliContext) -> None:
    spec = load_spec(Path(args.spec))
    payload = build_patch_payload(
        spec,
        name=patch_name_from_spec(spec, args.name),
        description=args.description,
        is_template=args.template,
    )
    client = ApiClient(ctx.api_url, timeout=ctx.timeout)
    save_patch(client, payload, ctx, check_template=args.compile)


def save_patch(client: ApiClient, payload: dict[str, Any], ctx: CliContext, *,
               existing: dict[str, Any] | None = None, check_template: bool = False) -> None:
    if existing is not None and not existing.get("updated_at"):
        raise PatchCliError("missing_patch_revision", "Reload the instrument before updating it.")
    checked = None
    if check_template or not payload.get("is_template"):
        checked = compile_payload_preflight(client, payload)
    if existing is None:
        saved = client.post("/patches", payload)
    else:
        saved = client.put("/patches/" + parse.quote(existing["id"], safe=""), {
            **payload, "expected_updated_at": existing["updated_at"],
        })
    print_payload({"patch": saved, "compile": checked, "stateChanged": True}, ctx)


def preview_or_apply(args, ctx, client, existing, proposed):
    proposed["schema_version"] = max(existing["schema_version"], proposed.get("schema_version", 1))
    check_metadata(proposed)
    check_graph_structure(proposed["graph"])
    plan = change_plan(existing, proposed)
    if args.apply is None:
        if args.compile or not proposed.get("is_template"):
            compile_payload_preflight(client, proposed)
        print_payload({"stateChanged": False, **plan}, ctx)
        return
    if args.apply != plan["applyToken"]:
        raise PatchCliError("patch_plan_changed", "The proposed graph or saved instrument changed. Preview this update again.")
    save_patch(client, proposed, ctx, existing=existing, check_template=args.compile)


def command_patch_update(args: argparse.Namespace, ctx: CliContext) -> None:
    spec = load_spec(Path(args.spec))
    if args.native:
        payload = native_patch(spec)
        for key in ("name", "description", "is_template"):
            override = getattr(args, "template" if key == "is_template" else key)
            if override is not None:
                payload[key] = override
    else:
        payload = build_patch_payload(spec, name=args.name, description=args.description, is_template=args.template)
    client = ApiClient(ctx.api_url, timeout=ctx.timeout)
    existing = client.get("/patches/" + parse.quote(args.patch_id, safe=""))
    if args.native:
        if spec.get("id") == existing["id"] and spec.get("updated_at") and spec["updated_at"] != existing["updated_at"]:
            raise PatchCliError("stale_native_patch", "The original revision changed. Fetch the instrument again.")
        proposed = payload
    else:
        if existing.get("always_on"):
            raise PatchCliError("invalid_activation", "Use a native graph for a Continuous instrument.")
        proposed = editable_patch(existing)
        proposed.update(graph=payload["graph"], schema_version=payload["schema_version"])
        for key, override in (("name", args.name), ("description", args.description),
                              ("is_template", args.template), ("instrument_type", None)):
            if override is not None or key in spec:
                proposed[key] = payload[key]
    preview_or_apply(args, ctx, client, existing, proposed)


def command_patch_import(args: argparse.Namespace, ctx: CliContext) -> None:
    payload = native_patch(load_spec(Path(args.file)))
    if args.name is not None:
        payload["name"] = args.name
        check_metadata(payload)
    client = ApiClient(ctx.api_url, timeout=ctx.timeout)
    instruments.apply_inputs(payload["graph"], args, client)
    save_patch(client, payload, ctx, check_template=args.compile)


def command_patch_edit(args: argparse.Namespace, ctx: CliContext) -> None:
    if not (args.assignments or args.formulas or args.asset or args.fm6 or args.dx7 or args.voice_number
            or args.name is not None or args.description is not None):
        raise PatchCliError("empty_edit", "Supply a metadata, parameter, formula, asset or voice edit.")
    client = ApiClient(ctx.api_url, timeout=ctx.timeout)
    existing = client.get("/patches/" + parse.quote(args.patch_id, safe=""))
    proposed = native_patch(existing)
    for key in ("name", "description"):
        if getattr(args, key) is not None:
            proposed[key] = getattr(args, key)
    graph = proposed["graph"]
    nodes = {node["id"]: node for node in graph["nodes"]}
    changed = set()
    for assignment in args.assignments:
        ref, _, raw = assignment.partition("=")
        node, key = parse_port_ref(ref, field="--set")
        if (node, key) in changed or key not in nodes.get(node, {}).get("params", {}):
            raise PatchCliError("invalid_edit", f"Choose a single existing parameter for '{ref}'.")
        if inbound_connections_for_target(graph, node, key) or formula_target_key(node, key) in graph.get("ui_layout", {}).get(INPUT_FORMULAS_LAYOUT_KEY, {}):
            raise PatchCliError("invalid_edit", f"'{ref}' is controlled by a connection or formula.")
        try:
            value = json.loads(raw)
        except ValueError as exc:
            raise PatchCliError("invalid_edit", "Use NODE.PARAM=JSON_VALUE, including quotes for strings.") from exc
        if not isinstance(value, (str, int, float)) or isinstance(value, float) and not math.isfinite(value):
            raise PatchCliError("invalid_edit", "Use a string, boolean or finite number.")
        nodes[node]["params"][key] = value
        changed.add((node, key))
    if args.formulas:
        proposed["graph"] = apply_input_formulas(graph, load_spec(Path(args.formulas)))
    instruments.apply_inputs(proposed["graph"], args, client)
    preview_or_apply(args, ctx, client, existing, proposed)


def command_patch_compile(args: argparse.Namespace, ctx: CliContext) -> None:
    client = ApiClient(ctx.api_url, timeout=ctx.timeout)
    print_payload(compile_existing_patch(client, args.patch_id), ctx)


def compile_payload_preflight(client: ApiClient, payload: dict[str, Any]) -> dict[str, Any]:
    result = client.post("/patches/compile", {"patch": editable_patch(payload)})
    return {"state": "compiled", "diagnostics": result.get("diagnostics", []), "orc": result["orc"]}


def compile_existing_patch(client: ApiClient, patch_id: str) -> dict[str, Any]:
    return compile_payload_preflight(client, client.get("/patches/" + parse.quote(patch_id, safe="")))


def add_global_options(parser: argparse.ArgumentParser) -> None:
    parser.add_argument("--api-url", default=DEFAULT_API_URL, help=f"Backend API base URL. Default: {DEFAULT_API_URL}")
    parser.add_argument("--json", action="store_true", help="Emit machine-readable JSON envelopes.")
    parser.add_argument("--debug", action="store_true", help="Include backend error detail in JSON errors.")
    parser.add_argument("--timeout", type=float, default=20.0, help="Backend request timeout in seconds. Default: 20.")


def add_spec_options(parser: argparse.ArgumentParser) -> None:
    parser.add_argument("spec", help="Patch spec file in YAML or JSON.")
    parser.add_argument("--name", help="Override patch name.")
    parser.add_argument("--description", help="Override patch description.")
    parser.add_argument("--template", action=argparse.BooleanOptionalAction, default=None, help="Mark patch as an Instrument Design template.")


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="orchestron_patch_cli",
        description=(
            "Create Orchestron Instrument Design patches from structured sound specs. "
            "The CLI generates Orchestron patch graph JSON, talks to the FastAPI backend, "
            "and can compile-preflight generated patches before create/update."
        ),
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog=(
            "Examples:\n"
            "  orchestron_patch_cli --json health\n"
            "  orchestron_patch_cli --json spec validate fm_pad.yaml\n"
            "  orchestron_patch_cli --json graph render fm_pad.yaml --out graph.json\n"
            "  orchestron_patch_cli --json patch create fm_pad.yaml --name \"Evolving FM Pad\" --compile\n"
            "  orchestron_patch_cli --json patch update PATCH_ID fm_pad.yaml --compile\n\n"
            "Spec principle: generated patches always use cpsmidi for pitch, ampmidi for velocity "
            "with const_i scale 1.0, madsr with I-rate constant/controller ADSR inputs, pan2 for mono-to-stereo, "
            "and a final Stereo Output block (paired outleta nodes with a stereo mapping). "
            "Use top-level formulas: entries to store GUI-compatible "
            "input formulas in graph.ui_layout.input_formulas.\n"
            f"Formula operators: {', '.join(PRECEDENCE)}, !, ? :. Functions: {', '.join(sorted(FUNCTIONS))}.\n"
            "Use I/K for conditions, comparisons, logic, limit bounds and pow exponents. Branches may carry audio."
        ),
    )
    add_global_options(parser)
    sub = parser.add_subparsers(dest="command", required=True)

    cap = sub.add_parser("capabilities", help="Discover local command paths, generator support and backend catalog size.")
    cap.add_argument("--offline", action="store_true", help="Skip the backend catalog request.")
    cap.set_defaults(func=command_capabilities)
    health = sub.add_parser("health", help="Check backend connectivity.")
    health.set_defaults(func=command_health)

    opcodes = sub.add_parser("opcodes", help="Inspect backend opcode catalog.")
    opcodes_sub = opcodes.add_subparsers(dest="opcodes_command", required=True)
    opcodes_list = opcodes_sub.add_parser("list", help="List available backend opcodes.")
    opcodes_list.add_argument("--category", help="Filter by opcode category.")
    opcodes_list.set_defaults(func=command_opcodes_list)
    opcodes_get = opcodes_sub.add_parser("get", help="Get one opcode by name.")
    opcodes_get.add_argument("name", help="Opcode name.")
    opcodes_get.set_defaults(func=command_opcodes_get)

    templates = sub.add_parser("templates", help="Inspect supported patch template families.")
    templates_sub = templates.add_subparsers(dest="templates_command", required=True)
    templates_list = templates_sub.add_parser("list", help="List supported families and opcodes.")
    templates_list.set_defaults(func=command_templates_list)

    spec = sub.add_parser("spec", help="Validate structured patch specs.")
    spec_sub = spec.add_subparsers(dest="spec_command", required=True)
    spec_validate = spec_sub.add_parser("validate", help="Validate a patch spec and generated graph invariants.")
    add_spec_options(spec_validate)
    spec_validate.add_argument("--online", action="store_true", help="Also compile against the live opcode catalog.")
    spec_validate.set_defaults(func=command_spec_validate)

    graph = sub.add_parser("graph", help="Generate graph JSON or compile a full draft without library writes.")
    graph_sub = graph.add_subparsers(dest="graph_command", required=True)
    graph_render = graph_sub.add_parser("render", help="Render graph JSON from a patch spec.")
    add_spec_options(graph_render)
    graph_render.add_argument("--out", help="Write graph JSON to this path instead of stdout.")
    graph_render.set_defaults(func=command_graph_render)

    patch = sub.add_parser("patch", help="Create, update, inspect, and compile Orchestron patches through the backend.")
    patch_sub = patch.add_subparsers(dest="patch_command", required=True)
    from orchestron_patch.cli import audition
    audition.register(patch_sub)
    instruments.register(sub, graph_sub)
    patch_list = patch_sub.add_parser("list", help="List backend patches.")
    patch_list.set_defaults(func=command_patch_list)
    patch_get = patch_sub.add_parser("get", help="Fetch a backend patch.")
    patch_get.add_argument("patch_id", help="Patch ID.")
    patch_get.add_argument("--out", help="Write a fresh native JSON definition. Referenced assets stay on this server.")
    patch_get.set_defaults(func=command_patch_get)
    export = patch_sub.add_parser("export", help="Download a portable native instrument including referenced assets.")
    export.add_argument("patch_id")
    export.add_argument("--out", required=True, help="Use .orch.instrument.zip to carry companion files.")
    export.set_defaults(func=command_patch_export)
    native = patch_sub.add_parser("import", help="Create an instrument from a native definition or API document.")
    native.add_argument("file")
    instruments.inputs(native)
    native.add_argument("--name")
    native.add_argument("--compile", action="store_true", help="Check even when saving a template.")
    native.set_defaults(func=command_patch_import)
    edit = patch_sub.add_parser("edit", help="Preview a targeted edit while preserving the existing graph.")
    edit.add_argument("patch_id")
    instruments.inputs(edit)
    edit.add_argument("--set", action="append", dest="assignments", default=[], metavar="NODE.PARAM=JSON_VALUE")
    edit.add_argument("--formulas", help="Merge a NODE.PORT to formula map, preserving other formulas.")
    edit.add_argument("--name")
    edit.add_argument("--description")
    edit.add_argument("--compile", action="store_true", help="Check even when saving a template.")
    edit.add_argument("--apply", metavar="TOKEN", help="Apply the exact reviewed change using the preview's applyToken.")
    edit.set_defaults(func=command_patch_edit)
    patch_create = patch_sub.add_parser("create", help="Create a backend patch from a spec.")
    add_spec_options(patch_create)
    patch_create.add_argument("--compile", action="store_true", help="Also compile when saving a template. Playable patches always compile.")
    patch_create.set_defaults(func=command_patch_create)
    patch_update = patch_sub.add_parser("update", help="Update an existing backend patch from a spec.")
    patch_update.add_argument("patch_id", help="Patch ID to update.")
    add_spec_options(patch_update)
    patch_update.add_argument("--native", action="store_true", help="Use a native definition instead of a generator spec.")
    patch_update.add_argument("--apply", metavar="TOKEN", help="Apply the reviewed replacement using the preview's applyToken.")
    patch_update.add_argument("--compile", action="store_true", help="Also compile when saving a template. Playable patches always compile.")
    patch_update.set_defaults(func=command_patch_update)
    patch_compile = patch_sub.add_parser("compile", help="Compile a saved instrument without creating a session.")
    patch_compile.add_argument("patch_id", help="Patch ID to compile.")
    patch_compile.set_defaults(func=command_patch_compile)

    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    ctx = CliContext(api_url=args.api_url, json_output=args.json, debug=args.debug, timeout=args.timeout)
    try:
        args.func(args, ctx)
    except PatchCliError as exc:
        output_error(exc, ctx)
        return 1
    except RenderError as exc:
        output_error(PatchCliError(exc.code, str(exc), data=exc.details), ctx)
        return 1
    except (OSError, ValueError) as exc:
        output_error(PatchCliError("invalid_input" if isinstance(exc, ValueError) else "io_error", str(exc)), ctx)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
