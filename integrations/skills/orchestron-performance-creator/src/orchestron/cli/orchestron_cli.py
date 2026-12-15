#!/usr/bin/env python3
from __future__ import annotations

import argparse
import copy
from dataclasses import dataclass
from datetime import datetime, timezone
import json
import math
from fractions import Fraction
from uuid import uuid4
import os
from pathlib import Path
import re
import shutil
import sys
import textwrap
from typing import Any
from urllib import error, parse, request

from orchestron.cli.formula_language import FUNCTIONS, PRECEDENCE, infer_rates, offline_binding_rates, parse_formula
from contextlib import nullcontext

from orchestron import mixer_midi, sample_player
from orchestron.authored_formats import PERFORMANCE_FORMATS, requirements

if __name__ == "__main__":
    # Keep exception classes identical when portable helpers import the entry point.
    sys.modules["orchestron.cli.orchestron_cli"] = sys.modules[__name__]

from orchestron.cli import project_commands


DEFAULT_API_URL = os.environ.get("ORCHESTRON_API_URL", "http://localhost:8000/api")
SESSION_DIR = Path(".orchestron")
SESSION_FILE = SESSION_DIR / "edit-session.json"
CURRENT_CONFIG_VERSION = 22
DEFAULT_PAD_COUNT = 8
MAX_STEPS_PER_PAD = 128
PAD_LOOP_PAUSE_BEATS = {1, 2, 4, 8, 16, 32}
MAX_PAD_LOOP_DEFINITIONS = 256
INPUT_FORMULAS_LAYOUT_KEY = "input_formulas"
FORMULA_TARGET_KEY_SEPARATOR = "::"
STANDARD_REVERB_PATCH_NAME = "reverb effect"
STANDARD_COMPRESSOR_PATCH_NAME = "compressor effect"
STANDARD_REVERB_BINDING_ID = "standard-reverb-effect"
STANDARD_COMPRESSOR_BINDING_ID = "standard-compressor-effect"
MASTER = "$master"
DIRECT_OUT_SEND_GAIN_EXPRESSION = "0.1 * in1"

SCALE_ROOTS = {
    "C": (0, False),
    "C#": (1, False),
    "Db": (1, True),
    "D": (2, False),
    "D#": (3, False),
    "Eb": (3, True),
    "E": (4, False),
    "F": (5, True),
    "F#": (6, False),
    "Gb": (6, True),
    "G": (7, False),
    "G#": (8, False),
    "Ab": (8, True),
    "A": (9, False),
    "A#": (10, False),
    "Bb": (10, True),
    "B": (11, False),
    "Cb": (11, True),
}
SHARP_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
FLAT_NAMES = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"]
MODE_INTERVALS = {
    "ionian": [0, 2, 4, 5, 7, 9, 11],
    "dorian": [0, 2, 3, 5, 7, 9, 10],
    "phrygian": [0, 1, 3, 5, 7, 8, 10],
    "lydian": [0, 2, 4, 6, 7, 9, 11],
    "mixolydian": [0, 2, 4, 5, 7, 9, 10],
    "aeolian": [0, 2, 3, 5, 7, 8, 10],
    "locrian": [0, 1, 3, 5, 6, 8, 10],
}
SCALE_TYPES = {"major", "neutral", "minor"}
CHORD_INTERVALS = {
    "5": [0, 7],
    "none": [0],
    "maj": [0, 4, 7],
    "min": [0, 3, 7],
    "dim": [0, 3, 6],
    "aug": [0, 4, 8],
    "sus2": [0, 2, 7],
    "sus4": [0, 5, 7],
    "maj7": [0, 4, 7, 11],
    "min7": [0, 3, 7, 10],
    "dom7": [0, 4, 7, 10],
    "m7b5": [0, 3, 6, 10],
    "dim7": [0, 3, 6, 9],
    "minmaj7": [0, 3, 7, 11],
}
CHORD_ALIASES = {
    "": "none",
    "none": "none",
    "maj": "maj",
    "major": "maj",
    "M": "maj",
    "min": "min",
    "minor": "min",
    "m": "min",
    "dim": "dim",
    "aug": "aug",
    "+": "aug",
    "sus2": "sus2",
    "sus4": "sus4",
    "maj7": "maj7",
    "major7": "maj7",
    "M7": "maj7",
    "min7": "min7",
    "minor7": "min7",
    "m7": "min7",
    "7": "dom7",
    "dom7": "dom7",
    "m7b5": "m7b5",
    "half-dim7": "m7b5",
    "dim7": "dim7",
    "minmaj7": "minmaj7",
    "mmaj7": "minmaj7",
}
ARPEGGIATOR_PATTERNS = {
    "up",
    "down",
    "up_down",
    "down_up",
    "as_played",
    "random",
    "chord",
    "inside_out",
    "outside_in",
}
ARPEGGIATOR_RATES = {"1/1", "1/2", "1/4", "1/8", "1/16", "1/32", "1/8T", "1/16T", "1/8D", "1/16D"}
GM_DRUMS = {
    "kick": 36,
    "snare": 38,
    "clap": 39,
    "closed_hat": 42,
    "open_hat": 46,
    "low_tom": 45,
    "mid_tom": 47,
    "high_tom": 50,
    "ride": 51,
    "crash": 49,
}
PAD_REF_RE = re.compile(r"^(?:p|pad)?([1-8])$", re.IGNORECASE)
PAD_LOOP_PAUSE_RE = re.compile(r"^P(1|2|4|8|16|32)$", re.IGNORECASE)
PAD_LOOP_GROUP_ID_RE = re.compile(r"^[A-Z]+$")
PAD_LOOP_SUPER_GROUP_ID_RE = re.compile(r"^[IVXLCDM]+$")
FORMULA_IDENTIFIER_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")


class OrchestronCliError(Exception):
    def __init__(
        self,
        code: str,
        message: str,
        *,
        retry: list[str] | None = None,
        path: str | None = None,
        data: dict[str, Any] | None = None,
        backend: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.retry = retry or []
        self.path = path
        self.data = data or {}
        self.backend = backend

    def to_json(self, *, debug: bool = False) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "ok": False,
            "schemaVersion": 1,
            "stateChanged": self.data.get("stateChanged", False),
            "error": {
                "code": self.code,
                "message": self.message,
                "stateChanged": self.data.get("stateChanged", False),
                "retry": self.retry or ["Correct the indicated field; inspect the current draft before retrying."],
            },
        }
        if self.path:
            payload["error"]["path"] = self.path
        if self.retry:
            payload["error"]["retry"] = self.retry
        if self.data:
            payload["error"].update(self.data)
        if debug and self.backend:
            payload["error"]["backend"] = self.backend
        return payload


@dataclass
class CliContext:
    api_url: str
    json_output: bool
    debug: bool
    timeout: float
    session_file: Path


class ApiClient:
    def __init__(self, api_url: str, *, timeout: float = 20.0) -> None:
        self.api_url = api_url.rstrip("/")
        self.timeout = timeout

    def get(self, path: str) -> Any:
        return self._request("GET", path)

    def post(self, path: str, payload: Any | None = None) -> Any:
        return self._request("POST", path, payload)

    def put(self, path: str, payload: Any | None = None) -> Any:
        return self._request("PUT", path, payload)

    def patch(self, path: str, payload: Any | None = None) -> Any:
        return self._request("PATCH", path, payload)

    def delete(self, path: str, payload: Any | None = None) -> Any:
        return self._request("DELETE", path, payload)

    def upload_project(self, path: Path, folder: str) -> Any:
        url = self._url("/bundles/import/project?" + parse.urlencode({"folder": folder}))
        with path.open("rb") as stream:
            req = request.Request(url, data=stream, method="POST", headers={
                "Content-Type": "application/zip", "Content-Length": str(os.fstat(stream.fileno()).st_size),
            })
            return self._open(req, operation="import project archive")

    def download_project(self, project_id: str, stream) -> None:
        req = request.Request(self._url("/bundles/export/project/" + parse.quote(project_id, safe="")))
        self._open(req, operation="export project archive", output=stream)

    def upload_sample(self, path: Path) -> Any:
        try:
            with path.open("rb") as source:
                body = source.read(sample_player.MAX_FILE_BYTES + 1)
        except OSError as exc:
            raise OrchestronCliError("sample_read_failed", str(exc)) from exc
        if not body or len(body) > sample_player.MAX_FILE_BYTES:
            raise OrchestronCliError("sample_size", "Choose a non-empty sample no larger than 64 MiB.")
        req = request.Request(self._url("/assets/samples"), data=body, method="POST", headers={
            "Content-Type": "application/octet-stream", "X-File-Name": parse.quote(path.name, safe=""),
        })
        return self._open(req, operation="upload sample")

    def upload_bundle(self, path: Path) -> Any:
        url = self._url("/bundles/import/expand")
        body = path.read_bytes()
        req = request.Request(
            url,
            data=body,
            method="POST",
            headers={
                "Content-Type": "application/octet-stream",
                "X-File-Name": path.name,
            },
        )
        return self._open(req, operation=f"upload bundle {path}")

    def _request(self, method: str, path: str, payload: Any | None = None) -> Any:
        data = None
        headers = {"Accept": "application/json"}
        if payload is not None:
            data = json.dumps(payload, ensure_ascii=True).encode("utf-8")
            headers["Content-Type"] = "application/json"
        req = request.Request(self._url(path), data=data, method=method, headers=headers)
        return self._open(req, operation=f"{method} {path}")

    def _url(self, path: str) -> str:
        if not path.startswith("/"):
            path = "/" + path
        return self.api_url + path

    def download(self, path: str, payload: Any) -> bytes:
        req = request.Request(self._url(path), data=json.dumps(payload).encode("utf-8"), method="POST",
                              headers={"Content-Type": "application/json", "Accept": "application/octet-stream"})
        return self._open(req, operation=f"POST {path}", binary=True)

    def _open(self, req: request.Request, *, operation: str, binary: bool = False, output=None) -> Any:
        try:
            with request.urlopen(req, timeout=self.timeout) as response:
                if output is not None:
                    shutil.copyfileobj(response, output)
                    return
                raw = response.read()
                if binary:
                    return raw
                if not raw:
                    return None
                text = raw.decode("utf-8")
                return json.loads(text)
        except error.HTTPError as exc:
            body = exc.read().decode("utf-8", errors="replace")
            retry = [
                f"Verify the backend is the expected Orchestron API: {self.api_url}.",
                "Run the same command with --debug to include the raw backend response.",
            ]
            if exc.code == 404:
                retry.append("Check the performance, patch, or session ID and retry.")
            if exc.code == 409:
                retry.append("Refresh the edit session or retry after stopping conflicting live activity.")
            if exc.code == 422:
                retry.append("Fix the validation error shown by the backend and retry.")
                try:
                    parsed_body = json.loads(body)
                except json.JSONDecodeError:
                    parsed_body = None
                detail = parsed_body.get("detail") if isinstance(parsed_body, dict) else None
                diagnostics = detail.get("diagnostics") if isinstance(detail, dict) else None
                if isinstance(diagnostics, list) and diagnostics:
                    raise OrchestronCliError(
                        "backend_validation_error",
                        "Backend validation failed: " + " | ".join(str(item) for item in diagnostics),
                        retry=retry,
                        data={"diagnostics": diagnostics},
                        backend={"status": exc.code, "reason": exc.reason, "body": body},
                    ) from exc
            raise OrchestronCliError(
                "backend_http_error",
                f"Backend rejected {operation}: HTTP {exc.code} {exc.reason}: {body}",
                retry=retry,
                backend={"status": exc.code, "reason": exc.reason, "body": body},
            ) from exc
        except error.URLError as exc:
            raise OrchestronCliError(
                "backend_unreachable",
                f"Could not reach Orchestron backend at {self.api_url}: {exc.reason}",
                retry=[
                    "Start the backend with `make run`.",
                    "Pass --api-url http://HOST:PORT/api if the backend is not on localhost:8000.",
                    "Run `orchestron_cli health` to check connectivity.",
                ],
            ) from exc
        except json.JSONDecodeError as exc:
            raise OrchestronCliError(
                "invalid_backend_json",
                f"Backend response for {operation} was not valid JSON.",
                retry=["Run with --debug and inspect the backend response."],
            ) from exc


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def normalize_name_key(value: str) -> str:
    return value.strip().lower()


def clamp_int(value: Any, low: int, high: int, *, field: str) -> int:
    try:
        parsed = int(value)
    except (TypeError, ValueError) as exc:
        raise OrchestronCliError("invalid_number", f"{field} must be an integer.", path=field) from exc
    return max(low, min(high, parsed))


def print_payload(payload: Any, ctx: CliContext) -> None:
    if ctx.json_output:
        print(json.dumps({"ok": True, "schemaVersion": 1, "result": payload}, ensure_ascii=True, indent=2))
        return
    if isinstance(payload, str):
        print(payload)
        return
    print(json.dumps(payload, ensure_ascii=True, indent=2))


def detail_lines(value: Any, width: int) -> list[str]:
    text = "" if value is None else str(value)
    wrapped: list[str] = []
    paragraphs = text.splitlines() or [""]
    for paragraph in paragraphs:
        paragraph = paragraph.strip()
        if not paragraph:
            wrapped.append("")
            continue
        wrapped.extend(
            textwrap.wrap(
                paragraph,
                width=width,
                break_long_words=True,
                break_on_hyphens=False,
            )
        )
    return wrapped or [""]


def print_table(
    rows: list[dict[str, Any]],
    columns: list[tuple[str, str]],
    ctx: CliContext,
    *,
    detail_columns: list[tuple[str, str]] | None = None,
) -> None:
    if ctx.json_output:
        print_payload(rows, ctx)
        return
    if not rows:
        print("(none)")
        return
    widths = []
    for key, label in columns:
        widths.append(max(len(label), *(len(str(row.get(key, ""))) for row in rows)))
    header = "  ".join(label.ljust(width) for (_, label), width in zip(columns, widths, strict=True))
    print(header)
    print("  ".join("-" * width for width in widths))
    for row in rows:
        print("  ".join(str(row.get(key, "")).ljust(width) for (key, _), width in zip(columns, widths, strict=True)))
        if detail_columns is None:
            continue
        for key, label in detail_columns:
            prefix = f"  {label}: "
            continuation = " " * len(prefix)
            width = max(24, shutil.get_terminal_size((100, 24)).columns - len(prefix))
            lines = detail_lines(row.get(key, ""), width)
            print(prefix + lines[0])
            for line in lines[1:]:
                print(continuation + line)


def load_edit_session(path: Path) -> dict[str, Any]:
    if not path.exists():
        raise OrchestronCliError(
            "edit_session_missing",
            f"No active edit session found at {path}.",
            retry=[
                "Run `orchestron_cli edit begin --performance PERFORMANCE_ID`.",
                "Run `orchestron_cli edit begin --new --name NAME`.",
                "Pass --session-file PATH if the edit session was stored elsewhere.",
            ],
        )
    from orchestron.song_session import active_api
    try:
        session = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(session, dict):
            raise ValueError("Expected a session object.")
        api_url = active_api.get()
        if api_url and session.get("apiUrl") and str(session["apiUrl"]).rstrip("/") != api_url.rstrip("/"):
            raise OrchestronCliError("edit_session_server", "The edit session belongs to another API server.",
                path=str(path), retry=["Use the original --api-url or choose another --session-file."])
        return session
    except ValueError as exc:
        raise OrchestronCliError(
            "edit_session_invalid",
            f"Edit session file {path} is not valid JSON.",
            retry=["Choose another --session-file or use edit begin --replace to preserve the old bytes."],
        ) from exc


def save_edit_session(path: Path, session: dict[str, Any]) -> None:
    from orchestron.song_session import atomic_write
    atomic_write(path, session)


def default_timing(tempo: int = 120) -> dict[str, int]:
    return {
        "tempoBPM": tempo,
        "meterNumerator": 4,
        "meterDenominator": 4,
        "stepsPerBeat": 4,
        "beatRateNumerator": 1,
        "beatRateDenominator": 1,
    }


def default_step() -> dict[str, Any]:
    return {"note": None, "chord": "none", "hold": False, "velocity": 127, "timingOffsetPercent": 0}


def empty_pad_loop_pattern() -> dict[str, Any]:
    return {"rootSequence": [], "groups": [], "superGroups": []}


def parse_int_range(value: Any, low: int, high: int, *, field: str) -> int:
    if isinstance(value, bool):
        raise OrchestronCliError("invalid_number", f"{field} must be an integer.", path=field)
    try:
        parsed = int(value)
    except (TypeError, ValueError) as exc:
        raise OrchestronCliError("invalid_number", f"{field} must be an integer.", path=field) from exc
    if parsed < low or parsed > high:
        raise OrchestronCliError("number_out_of_range", f"{field} must be in {low}..{high}.", path=field)
    return parsed


def parse_user_pad_index(value: Any, *, field: str) -> int:
    if isinstance(value, str):
        match = PAD_REF_RE.match(value.strip())
        if not match:
            raise OrchestronCliError(
                "invalid_pad",
                f"{field} must be a pad 1..8 or P1..P8.",
                path=field,
                retry=["Use pad numbers as displayed in the performance UI, for example 1, 2, or P4."],
            )
        return int(match.group(1)) - 1
    return parse_int_range(value, 1, DEFAULT_PAD_COUNT, field=field) - 1


def parse_internal_pad_index(value: Any, *, field: str) -> int:
    return parse_int_range(value, 0, DEFAULT_PAD_COUNT - 1, field=field)


def parse_score_pad_index(spec: dict[str, Any], *, fallback: int, field: str) -> int:
    if "pad" in spec:
        return parse_user_pad_index(spec["pad"], field=f"{field}.pad")
    if "padLabel" in spec:
        return parse_user_pad_index(spec["padLabel"], field=f"{field}.padLabel")
    if "pad_label" in spec:
        return parse_user_pad_index(spec["pad_label"], field=f"{field}.pad_label")
    if "padIndex" in spec:
        return parse_internal_pad_index(spec["padIndex"], field=f"{field}.padIndex")
    if "pad_index" in spec:
        return parse_internal_pad_index(spec["pad_index"], field=f"{field}.pad_index")
    return fallback


def split_assignment(value: str, *, field: str, left_label: str) -> tuple[str, str]:
    if "=" not in value:
        raise OrchestronCliError(
            "invalid_assignment",
            f"{field} must use {left_label}=VALUE syntax.",
            path=field,
            retry=[f"Example: {left_label}=1 2 P4 3."],
        )
    left, right = value.split("=", 1)
    left = left.strip()
    right = right.strip()
    if not left or not right:
        raise OrchestronCliError("invalid_assignment", f"{field} must include both sides of {left_label}=VALUE.", path=field)
    return left, right


def is_valid_formula_identifier(value: str) -> bool:
    return bool(FORMULA_IDENTIFIER_RE.fullmatch(value))


def formula_target_key(to_node_id: str, to_port_id: str) -> str:
    return f"{to_node_id}{FORMULA_TARGET_KEY_SEPARATOR}{to_port_id}"


def parse_target_port_ref(value: str, *, field: str) -> tuple[str, str]:
    text = value.strip()
    if FORMULA_TARGET_KEY_SEPARATOR in text:
        left, right = text.split(FORMULA_TARGET_KEY_SEPARATOR, 1)
    elif "." in text:
        left, right = text.rsplit(".", 1)
    else:
        raise OrchestronCliError(
            "invalid_port_ref",
            f"{field} must use NODE.PORT or NODE::PORT syntax.",
            path=field,
            retry=["Example: --target filter.xcf or --target filter::xcf."],
        )
    node_id = left.strip()
    port_id = right.strip()
    if not node_id or not port_id:
        raise OrchestronCliError("invalid_port_ref", f"{field} must include both node ID and port ID.", path=field)
    return node_id, port_id


def parse_source_port_ref(value: str, *, field: str) -> tuple[str, str]:
    text = value.strip()
    if "." not in text:
        raise OrchestronCliError(
            "invalid_port_ref",
            f"{field} must use NODE.PORT syntax.",
            path=field,
            retry=["Example: --input in1=osc.aout."],
        )
    node_id, port_id = text.rsplit(".", 1)
    node_id = node_id.strip()
    port_id = port_id.strip()
    if not node_id or not port_id:
        raise OrchestronCliError("invalid_port_ref", f"{field} must include both node ID and port ID.", path=field)
    return node_id, port_id


def parse_formula_input_assignment(value: str, *, field: str) -> dict[str, str]:
    token, source = split_assignment(value, field=field, left_label="TOKEN")
    if not is_valid_formula_identifier(token):
        raise OrchestronCliError(
            "invalid_formula_token",
            f"{field} token '{token}' is not a valid formula identifier.",
            path=field,
            retry=["Use tokens such as in1, in2, dry, wet, or mod_a."],
        )
    from_node_id, from_port_id = parse_source_port_ref(source, field=f"{field}.source")
    return {"token": token, "from_node_id": from_node_id, "from_port_id": from_port_id}


def validate_formula_expression(expression: str, bindings: list[dict[str, str]], *, field: str = "expression") -> None:
    rates = offline_binding_rates(bindings)
    try:
        infer_rates(parse_formula(expression), rates)
    except (ValueError, RecursionError) as exc:
        raise OrchestronCliError(
            "invalid_formula", str(exc), path=field,
            retry=[f"Check the expression and connected tokens: {', '.join(rates)}. Functions: {', '.join(sorted(FUNCTIONS))}."],
        ) from exc


def read_input_formula_map(ui_layout: dict[str, Any]) -> dict[str, dict[str, Any]]:
    raw_formulas = ui_layout.get(INPUT_FORMULAS_LAYOUT_KEY)
    if not isinstance(raw_formulas, dict):
        return {}
    formulas: dict[str, dict[str, Any]] = {}
    for target_key, raw_config in raw_formulas.items():
        if not isinstance(target_key, str) or FORMULA_TARGET_KEY_SEPARATOR not in target_key:
            continue
        if not isinstance(raw_config, dict) or not isinstance(raw_config.get("expression"), str):
            continue
        inputs = []
        raw_inputs = raw_config.get("inputs")
        if isinstance(raw_inputs, list):
            for raw_input in raw_inputs:
                if not isinstance(raw_input, dict):
                    continue
                token = raw_input.get("token")
                from_node_id = raw_input.get("from_node_id")
                from_port_id = raw_input.get("from_port_id")
                if not isinstance(token, str) or not is_valid_formula_identifier(token):
                    continue
                if not isinstance(from_node_id, str) or not from_node_id.strip():
                    continue
                if not isinstance(from_port_id, str) or not from_port_id.strip():
                    continue
                inputs.append(
                    {
                        "token": token.strip(),
                        "from_node_id": from_node_id.strip(),
                        "from_port_id": from_port_id.strip(),
                    }
                )
        formulas[target_key] = {"expression": raw_config["expression"], "inputs": inputs}
    return formulas


def write_input_formula_map(ui_layout: dict[str, Any], formulas: dict[str, dict[str, Any]]) -> dict[str, Any]:
    next_layout = copy.deepcopy(ui_layout)
    if not formulas:
        next_layout.pop(INPUT_FORMULAS_LAYOUT_KEY, None)
        return next_layout
    next_layout[INPUT_FORMULAS_LAYOUT_KEY] = {
        target_key: {
            "expression": config["expression"],
            "inputs": [
                {
                    "token": binding["token"],
                    "from_node_id": binding["from_node_id"],
                    "from_port_id": binding["from_port_id"],
                }
                for binding in config.get("inputs", [])
            ],
        }
        for target_key, config in sorted(formulas.items())
    }
    return next_layout


def describe_formula_operands() -> dict[str, Any]:
    return {
        "operators": [*PRECEDENCE, "?", ":"],
        "grouping": ["(", ")"],
        "unary": ["+", "-", "!"],
        "functions": sorted(FUNCTIONS),
        "literals": ["sr"],
        "numbers": "Finite decimals including 1e-7.",
        "rates": "Use I/K for conditions, comparisons, logic, limit bounds and pow exponents. Results may be audio.",
        "arguments": {"min": "2+", "max": "2+", "limit": 3, "pow": 2, "others": 1},
        "inputs": "Input tokens bound to existing source connections, usually in1, in2, ...",
        "examples": ["0.1 * in1", "in1 + (in2 * 0.5)", "ampdb(dbamp(in1) - 6)", "sr / 2"],
    }


def require_patch_graph(patch: dict[str, Any]) -> dict[str, Any]:
    graph = patch.get("graph")
    if not isinstance(graph, dict):
        raise OrchestronCliError("invalid_patch_graph", "Patch response does not include a valid graph object.")
    return graph


def patch_update_payload(patch: dict[str, Any], graph: dict[str, Any]) -> dict[str, Any]:
    payload = {
        "name": patch.get("name", "Untitled Patch"),
        "description": patch.get("description", ""),
        "schema_version": patch.get("schema_version", 1),
        "graph": graph,
    }
    if "is_template" in patch:
        payload["is_template"] = bool(patch["is_template"])
    if "always_on" in patch:
        payload["always_on"] = bool(patch["always_on"])
    if "instrument_type" in patch:
        payload["instrument_type"] = patch["instrument_type"]
    return payload


def save_formula_edit(client: ApiClient, patch: dict[str, Any], graph: dict[str, Any]) -> dict[str, Any]:
    payload = patch_update_payload(patch, graph)
    if not patch.get("updated_at"):
        raise OrchestronCliError("missing_patch_revision", "Load the latest instrument before editing its graph.")
    if not payload.get("is_template"):
        client.post("/patches/compile", {"patch": payload})
    return client.put(f"/patches/{parse.quote(str(patch['id']), safe='')}", {
        **payload, "expected_updated_at": patch["updated_at"],
    })


def patch_node_by_id(graph: dict[str, Any], node_id: str, *, field: str = "target") -> dict[str, Any]:
    nodes = graph.get("nodes")
    if not isinstance(nodes, list):
        raise OrchestronCliError("invalid_patch_graph", "Patch graph has no valid nodes list.", path="graph.nodes")
    for node in nodes:
        if isinstance(node, dict) and node.get("id") == node_id:
            return node
    raise OrchestronCliError(
        "formula_target_not_found",
        f"Patch graph has no node '{node_id}'.",
        path=field,
        retry=["Run `orchestron_cli patches get PATCH` and inspect graph.nodes[].id."],
    )


def validate_formula_target_input(
    graph: dict[str, Any],
    *,
    target_node_id: str,
    target_port_id: str,
    target_opcode_spec: dict[str, Any] | None,
) -> dict[str, Any]:
    node = patch_node_by_id(graph, target_node_id)
    if not target_opcode_spec:
        return node
    inputs = target_opcode_spec.get("inputs")
    if not isinstance(inputs, list):
        return node
    input_ids = [item.get("id") for item in inputs if isinstance(item, dict) and isinstance(item.get("id"), str)]
    if target_port_id not in input_ids:
        opcode = node.get("opcode", target_opcode_spec.get("name", "unknown"))
        raise OrchestronCliError(
            "formula_target_input_not_found",
            f"Opcode '{opcode}' has no input port '{target_port_id}'.",
            path="target",
            retry=[f"Use one of: {', '.join(input_ids)}." if input_ids else "Inspect the opcode inputs and retry."],
        )
    return node


def inbound_connections_for_target(graph: dict[str, Any], target_node_id: str, target_port_id: str) -> list[dict[str, Any]]:
    connections = graph.get("connections")
    if not isinstance(connections, list):
        raise OrchestronCliError("invalid_patch_graph", "Patch graph has no valid connections list.", path="graph.connections")
    return [
        connection
        for connection in connections
        if isinstance(connection, dict)
        and connection.get("to_node_id") == target_node_id
        and connection.get("to_port_id") == target_port_id
        and isinstance(connection.get("from_node_id"), str)
        and isinstance(connection.get("from_port_id"), str)
    ]


def next_auto_formula_token(used_tokens: set[str], start_index: int) -> str:
    index = max(1, start_index)
    while f"in{index}" in used_tokens:
        index += 1
    return f"in{index}"


def source_binding_key(node_id: str, port_id: str) -> tuple[str, str]:
    return node_id, port_id


def build_formula_input_bindings(
    graph: dict[str, Any],
    *,
    target_node_id: str,
    target_port_id: str,
    assignments: list[str],
) -> list[dict[str, str]]:
    inbound_connections = inbound_connections_for_target(graph, target_node_id, target_port_id)
    inbound_sources = {
        source_binding_key(str(connection["from_node_id"]), str(connection["from_port_id"]))
        for connection in inbound_connections
    }
    if assignments:
        bindings: list[dict[str, str]] = []
        seen_tokens: set[str] = set()
        seen_sources: set[tuple[str, str]] = set()
        for index, assignment in enumerate(assignments):
            binding = parse_formula_input_assignment(assignment, field=f"input[{index}]")
            source_key = source_binding_key(binding["from_node_id"], binding["from_port_id"])
            if binding["token"] in seen_tokens:
                raise OrchestronCliError(
                    "duplicate_formula_token",
                    f"Formula token '{binding['token']}' is bound more than once.",
                    path=f"input[{index}]",
                )
            if source_key in seen_sources:
                raise OrchestronCliError(
                    "duplicate_formula_source",
                    f"Source '{binding['from_node_id']}.{binding['from_port_id']}' is bound more than once.",
                    path=f"input[{index}]",
                )
            if source_key not in inbound_sources:
                raise OrchestronCliError(
                    "formula_source_not_connected",
                    (
                        f"Source '{binding['from_node_id']}.{binding['from_port_id']}' is not connected "
                        f"to target '{target_node_id}.{target_port_id}'."
                    ),
                    path=f"input[{index}]",
                    retry=[
                        "Choose one of the current inbound connections for this target input.",
                        "Formula bindings cannot create graph connections; create/import the connection first.",
                    ],
                )
            seen_tokens.add(binding["token"])
            seen_sources.add(source_key)
            bindings.append(binding)
        return bindings

    bindings = []
    used_sources: set[tuple[str, str]] = set()
    used_tokens: set[str] = set()
    next_index = 1
    for connection in inbound_connections:
        source_key = source_binding_key(str(connection["from_node_id"]), str(connection["from_port_id"]))
        if source_key in used_sources:
            continue
        token = next_auto_formula_token(used_tokens, next_index)
        next_index += 1
        used_sources.add(source_key)
        used_tokens.add(token)
        bindings.append({"token": token, "from_node_id": source_key[0], "from_port_id": source_key[1]})
    return bindings


def input_formula_rows(graph: dict[str, Any]) -> list[dict[str, Any]]:
    ui_layout = graph.get("ui_layout") if isinstance(graph.get("ui_layout"), dict) else {}
    formulas = read_input_formula_map(ui_layout)
    rows: list[dict[str, Any]] = []
    for target_key, config in sorted(formulas.items()):
        target = parse_target_port_ref(target_key, field="target")
        inputs = [
            f"{binding['token']}={binding['from_node_id']}.{binding['from_port_id']}"
            for binding in config.get("inputs", [])
        ]
        rows.append(
            {
                "target": f"{target[0]}.{target[1]}",
                "target_key": target_key,
                "expression": config.get("expression", ""),
                "input_count": len(inputs),
                "inputs": ", ".join(inputs),
            }
        )
    return rows


def graph_with_input_formula(
    graph: dict[str, Any],
    *,
    target_node_id: str,
    target_port_id: str,
    expression: str,
    assignments: list[str],
    target_opcode_spec: dict[str, Any] | None = None,
) -> tuple[dict[str, Any], dict[str, Any]]:
    next_graph = copy.deepcopy(graph)
    validate_formula_target_input(
        next_graph,
        target_node_id=target_node_id,
        target_port_id=target_port_id,
        target_opcode_spec=target_opcode_spec,
    )
    bindings = build_formula_input_bindings(
        next_graph,
        target_node_id=target_node_id,
        target_port_id=target_port_id,
        assignments=assignments,
    )
    validate_formula_expression(expression, bindings)
    ui_layout = next_graph.get("ui_layout")
    if not isinstance(ui_layout, dict):
        ui_layout = {}
    formulas = read_input_formula_map(ui_layout)
    target_key = formula_target_key(target_node_id, target_port_id)
    formula_config = {"expression": expression.strip(), "inputs": bindings}
    formulas[target_key] = formula_config
    next_graph["ui_layout"] = write_input_formula_map(ui_layout, formulas)
    return next_graph, formula_config


def graph_without_input_formula(
    graph: dict[str, Any],
    *,
    target_node_id: str,
    target_port_id: str,
) -> tuple[dict[str, Any], bool]:
    next_graph = copy.deepcopy(graph)
    ui_layout = next_graph.get("ui_layout")
    if not isinstance(ui_layout, dict):
        ui_layout = {}
    formulas = read_input_formula_map(ui_layout)
    target_key = formula_target_key(target_node_id, target_port_id)
    existed = target_key in formulas
    formulas.pop(target_key, None)
    next_graph["ui_layout"] = write_input_formula_map(ui_layout, formulas)
    return next_graph, existed


def parse_pad_assignment(value: str, *, field: str) -> tuple[int, str]:
    pad_text, payload = split_assignment(value, field=field, left_label="PAD")
    return parse_user_pad_index(pad_text, field=f"{field}.pad"), payload


def normalize_pad_loop_group_id(value: Any, *, field: str) -> str:
    if not isinstance(value, str):
        raise OrchestronCliError("invalid_pad_loop_group", f"{field} must be a group label.", path=field)
    group_id = value.strip().upper()
    if not PAD_LOOP_GROUP_ID_RE.match(group_id):
        raise OrchestronCliError(
            "invalid_pad_loop_group",
            f"{field} must be a capital-letter group label such as A or B.",
            path=field,
        )
    return group_id


def normalize_pad_loop_super_group_id(value: Any, *, field: str) -> str:
    if not isinstance(value, str):
        raise OrchestronCliError("invalid_pad_loop_super_group", f"{field} must be a super-group label.", path=field)
    super_group_id = value.strip().upper()
    if not PAD_LOOP_SUPER_GROUP_ID_RE.match(super_group_id):
        raise OrchestronCliError(
            "invalid_pad_loop_super_group",
            f"{field} must be a roman-numeral super-group label such as I or II.",
            path=field,
        )
    return super_group_id


def parse_optional_bool(value: Any, *, field: str) -> bool | None:
    if value is None:
        return None
    if isinstance(value, bool):
        return value
    if isinstance(value, str):
        lowered = value.strip().lower()
        if lowered in {"1", "true", "yes", "on"}:
            return True
        if lowered in {"0", "false", "no", "off"}:
            return False
    raise OrchestronCliError("invalid_boolean", f"{field} must be true or false.", path=field)


def sequence_entries(raw: Any, *, field: str) -> list[Any]:
    if raw is None:
        return []
    if isinstance(raw, str):
        text = raw.strip()
        return [token for token in re.split(r"[\s,]+", text) if token] if text else []
    if isinstance(raw, list):
        return raw
    raise OrchestronCliError(
        "invalid_pad_loop_sequence",
        f"{field} must be a sequence string or a list.",
        path=field,
        retry=["Use tokens like `1 2 P4 3`, or a YAML list such as `[1, 2, P4, 3]`."],
    )


def pad_loop_item_level(item: dict[str, Any]) -> int:
    if item["type"] in {"pad", "pause"}:
        return 0
    if item["type"] == "group":
        return 1
    return 2


def pad_loop_container_level(context: str) -> int:
    return {"group": 1, "super": 2, "root": 3}[context]


def assert_pad_loop_item_allowed(item: dict[str, Any], *, context: str, field: str) -> None:
    if pad_loop_item_level(item) < pad_loop_container_level(context):
        return
    raise OrchestronCliError(
        "invalid_pad_loop_hierarchy",
        f"{field} cannot contain {item['type']} references in a {context} sequence.",
        path=field,
        retry=[
            "Groups may contain only pads and pauses.",
            "Super-groups may contain pads, pauses, and groups.",
            "Root sequences may contain pads, pauses, groups, and super-groups.",
        ],
    )


def pad_loop_pause_item(length_beats: Any, *, field: str) -> dict[str, Any]:
    length = parse_int_range(length_beats, 1, 32, field=field)
    if length not in PAD_LOOP_PAUSE_BEATS:
        raise OrchestronCliError(
            "invalid_pad_loop_pause",
            f"{field} must be one of P1, P2, P4, P8, P16, or P32.",
            path=field,
        )
    return {"type": "pause", "lengthBeats": length}


def parse_structured_pad_loop_item(
    raw: dict[str, Any],
    *,
    context: str,
    group_ids: set[str],
    super_group_ids: set[str],
    field: str,
) -> dict[str, Any]:
    item_type = str(raw.get("type", "")).strip().lower()
    if item_type == "pad":
        if "pad" in raw:
            return {"type": "pad", "padIndex": parse_user_pad_index(raw["pad"], field=f"{field}.pad")}
        if "padIndex" in raw:
            return {"type": "pad", "padIndex": parse_internal_pad_index(raw["padIndex"], field=f"{field}.padIndex")}
        if "pad_index" in raw:
            return {"type": "pad", "padIndex": parse_internal_pad_index(raw["pad_index"], field=f"{field}.pad_index")}
        raise OrchestronCliError("invalid_pad_loop_item", f"{field} pad item needs pad or padIndex.", path=field)
    if item_type == "pause":
        length = raw.get("lengthBeats", raw.get("length_beats", raw.get("beats", raw.get("length"))))
        return pad_loop_pause_item(length, field=f"{field}.lengthBeats")
    if item_type == "group":
        group_id = normalize_pad_loop_group_id(raw.get("groupId", raw.get("group_id", raw.get("id"))), field=f"{field}.groupId")
        if group_id not in group_ids:
            raise OrchestronCliError("unknown_pad_loop_group", f"{field} references unknown group '{group_id}'.", path=field)
        return {"type": "group", "groupId": group_id}
    if item_type in {"super", "super_group", "supergroup"}:
        super_group_id = normalize_pad_loop_super_group_id(
            raw.get("superGroupId", raw.get("super_group_id", raw.get("id"))),
            field=f"{field}.superGroupId",
        )
        if super_group_id not in super_group_ids:
            raise OrchestronCliError("unknown_pad_loop_super_group", f"{field} references unknown super-group '{super_group_id}'.", path=field)
        return {"type": "super", "superGroupId": super_group_id}
    raise OrchestronCliError(
        "invalid_pad_loop_item",
        f"{field} must be a pad, pause, group, or super item.",
        path=field,
    )


def prefixed_pad_loop_item(
    prefix: str,
    value: str,
    *,
    group_ids: set[str],
    super_group_ids: set[str],
    field: str,
) -> dict[str, Any] | None:
    normalized_prefix = prefix.strip().lower().replace("-", "_")
    if normalized_prefix in {"pad", "p"}:
        return {"type": "pad", "padIndex": parse_user_pad_index(value, field=field)}
    if normalized_prefix in {"pause", "rest"}:
        return pad_loop_pause_item(value, field=field)
    if normalized_prefix in {"group", "g"}:
        group_id = normalize_pad_loop_group_id(value, field=field)
        if group_id not in group_ids:
            raise OrchestronCliError("unknown_pad_loop_group", f"{field} references unknown group '{group_id}'.", path=field)
        return {"type": "group", "groupId": group_id}
    if normalized_prefix in {"super", "super_group", "supergroup", "sg", "s"}:
        super_group_id = normalize_pad_loop_super_group_id(value, field=field)
        if super_group_id not in super_group_ids:
            raise OrchestronCliError("unknown_pad_loop_super_group", f"{field} references unknown super-group '{super_group_id}'.", path=field)
        return {"type": "super", "superGroupId": super_group_id}
    return None


def parse_string_pad_loop_item(
    token: str,
    *,
    context: str,
    group_ids: set[str],
    super_group_ids: set[str],
    field: str,
) -> dict[str, Any]:
    token = token.strip()
    if not token:
        raise OrchestronCliError("invalid_pad_loop_item", f"{field} contains an empty token.", path=field)
    if ":" in token:
        prefix, value = token.split(":", 1)
        item = prefixed_pad_loop_item(prefix, value, group_ids=group_ids, super_group_ids=super_group_ids, field=field)
        if item is not None:
            return item
    pause_match = PAD_LOOP_PAUSE_RE.match(token)
    if pause_match:
        return {"type": "pause", "lengthBeats": int(pause_match.group(1))}
    pad_match = PAD_REF_RE.match(token)
    if pad_match:
        return {"type": "pad", "padIndex": int(pad_match.group(1)) - 1}
    label = token.upper()
    if context == "super" and PAD_LOOP_GROUP_ID_RE.match(label):
        if label not in group_ids:
            raise OrchestronCliError("unknown_pad_loop_group", f"{field} references unknown group '{label}'.", path=field)
        return {"type": "group", "groupId": label}
    if context == "root" and PAD_LOOP_GROUP_ID_RE.match(label):
        is_group = label in group_ids
        is_super = label in super_group_ids
        if is_group and is_super:
            raise OrchestronCliError(
                "ambiguous_pad_loop_reference",
                f"{field} token '{label}' matches both a group and a super-group.",
                path=field,
                retry=[f"Use group:{label} or super:{label} to disambiguate."],
            )
        if is_group:
            return {"type": "group", "groupId": label}
        if is_super:
            return {"type": "super", "superGroupId": label}
    raise OrchestronCliError(
        "invalid_pad_loop_item",
        f"Unsupported pad-loop token '{token}' in {field}.",
        path=field,
        retry=[
            "Use pads 1..8, pauses P1/P2/P4/P8/P16/P32, group labels like A, or super-group labels like I.",
            "Use prefixes such as group:A or super:I when a token is ambiguous.",
        ],
    )


def parse_pad_loop_sequence(
    raw: Any,
    *,
    context: str,
    group_ids: set[str],
    super_group_ids: set[str],
    field: str,
) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    for index, entry in enumerate(sequence_entries(raw, field=field)):
        item_field = f"{field}[{index}]"
        if isinstance(entry, int) and not isinstance(entry, bool):
            item = {"type": "pad", "padIndex": parse_user_pad_index(entry, field=item_field)}
        elif isinstance(entry, str):
            item = parse_string_pad_loop_item(
                entry,
                context=context,
                group_ids=group_ids,
                super_group_ids=super_group_ids,
                field=item_field,
            )
        elif isinstance(entry, dict):
            item = parse_structured_pad_loop_item(
                entry,
                context=context,
                group_ids=group_ids,
                super_group_ids=super_group_ids,
                field=item_field,
            )
        else:
            raise OrchestronCliError("invalid_pad_loop_item", f"{item_field} is not a valid pad-loop item.", path=item_field)
        assert_pad_loop_item_allowed(item, context=context, field=item_field)
        items.append(item)
        if len(items) > 256:
            raise OrchestronCliError("pad_loop_sequence_too_long", f"{field} may contain at most 256 items.", path=field)
    return items


def definition_records_from_assignments(assignments: list[str] | None, *, field: str) -> list[dict[str, Any]]:
    records = []
    for index, assignment in enumerate(assignments or []):
        item_field = f"{field}[{index}]"
        definition_id, sequence = split_assignment(assignment, field=item_field, left_label="ID")
        records.append({"id": definition_id, "sequence": sequence})
    return records


def definition_records_from_raw(raw: Any, *, field: str) -> list[dict[str, Any]]:
    if raw is None:
        return []
    if isinstance(raw, dict):
        return [{"id": key, "sequence": value} for key, value in raw.items()]
    if isinstance(raw, list):
        records = []
        for index, entry in enumerate(raw):
            item_field = f"{field}[{index}]"
            if isinstance(entry, str):
                definition_id, sequence = split_assignment(entry, field=item_field, left_label="ID")
                records.append({"id": definition_id, "sequence": sequence})
                continue
            if isinstance(entry, dict):
                records.append(dict(entry))
                continue
            raise OrchestronCliError("invalid_pad_loop_definition", f"{item_field} must be an object or ID=SEQUENCE string.", path=item_field)
        return records
    raise OrchestronCliError("invalid_pad_loop_definition", f"{field} must be a mapping or list.", path=field)


def parse_pad_loop_group_definitions(
    raw: Any,
    *,
    kind: str,
    field: str,
    group_ids: set[str] | None = None,
) -> list[dict[str, Any]]:
    definitions = []
    seen: set[str] = set()
    for index, record in enumerate(definition_records_from_raw(raw, field=field)):
        item_field = f"{field}[{index}]"
        raw_id = record.get("id", record.get("label", record.get("name")))
        if kind == "group":
            definition_id = normalize_pad_loop_group_id(raw_id, field=f"{item_field}.id")
            context = "group"
            known_group_ids: set[str] = set()
        else:
            definition_id = normalize_pad_loop_super_group_id(raw_id, field=f"{item_field}.id")
            context = "super"
            known_group_ids = group_ids or set()
        if definition_id in seen:
            raise OrchestronCliError("duplicate_pad_loop_definition", f"Duplicate pad-loop {kind} '{definition_id}'.", path=item_field)
        seen.add(definition_id)
        sequence = record.get("sequence", record.get("items", record.get("rootSequence", record.get("root_sequence"))))
        definitions.append(
            {
                "id": definition_id,
                "sequence": parse_pad_loop_sequence(
                    sequence,
                    context=context,
                    group_ids=known_group_ids,
                    super_group_ids=set(),
                    field=f"{item_field}.sequence",
                ),
            }
        )
        if len(definitions) > MAX_PAD_LOOP_DEFINITIONS:
            raise OrchestronCliError("too_many_pad_loop_definitions", f"{field} may contain at most {MAX_PAD_LOOP_DEFINITIONS} definitions.", path=field)
    return definitions


def parse_pad_loop_pattern(raw: Any, *, field: str = "pad_loop") -> dict[str, Any]:
    if raw is None:
        return empty_pad_loop_pattern()
    if isinstance(raw, dict):
        groups_raw = raw.get("groups")
        groups = parse_pad_loop_group_definitions(groups_raw, kind="group", field=f"{field}.groups")
        group_ids = {group["id"] for group in groups}
        super_raw = raw.get("superGroups", raw.get("super_groups", raw.get("supers")))
        super_groups = parse_pad_loop_group_definitions(
            super_raw,
            kind="super",
            field=f"{field}.super_groups",
            group_ids=group_ids,
        )
        super_group_ids = {group["id"] for group in super_groups}
        root_raw = raw.get("rootSequence", raw.get("root_sequence", raw.get("root", raw.get("sequence", raw.get("items")))))
        root_sequence = parse_pad_loop_sequence(
            root_raw,
            context="root",
            group_ids=group_ids,
            super_group_ids=super_group_ids,
            field=f"{field}.root",
        )
    else:
        groups = []
        super_groups = []
        root_sequence = parse_pad_loop_sequence(raw, context="root", group_ids=set(), super_group_ids=set(), field=field)
    pattern = {"rootSequence": root_sequence, "groups": groups, "superGroups": super_groups}
    if isinstance(raw, dict) and isinstance(raw.get("definitionColors"), dict):
        keys = {*(f"pad:{i}" for i in range(8)), *(f"group:{g['id']}" for g in groups),
                *(f"super:{g['id']}" for g in super_groups)}
        colors = {key: value.lower() for key, value in raw["definitionColors"].items()
                  if key in keys and isinstance(value, str) and re.fullmatch(r"#[0-9a-fA-F]{6}", value)}
        if colors:
            pattern["definitionColors"] = colors
    validate_pad_loop_library(pattern)
    return pattern


def validate_pad_loop_library(pattern: dict[str, Any]) -> None:
    for items in [pattern["rootSequence"], *(definition["sequence"] for definition in
                  [*pattern["groups"], *pattern["superGroups"]])]:
        compile_pad_loop_items(pattern, items, depth=0)
        for item in items:
            if item["type"] in {"group", "super"} and not compile_pad_loop_items(pattern, [item], depth=0):
                raise OrchestronCliError("empty_pad_loop_reference", "Fill a definition before placing it.")


def parse_pad_loop_pattern_from_cli(
    *,
    root_sequence: str | None,
    group_assignments: list[str] | None,
    super_group_assignments: list[str] | None,
) -> dict[str, Any] | None:
    if root_sequence is None and not group_assignments and not super_group_assignments:
        return None
    groups = parse_pad_loop_group_definitions(
        definition_records_from_assignments(group_assignments, field="pad_loop_group"),
        kind="group",
        field="pad_loop_group",
    )
    group_ids = {group["id"] for group in groups}
    super_groups = parse_pad_loop_group_definitions(
        definition_records_from_assignments(super_group_assignments, field="pad_loop_super_group"),
        kind="super",
        field="pad_loop_super_group",
        group_ids=group_ids,
    )
    super_group_ids = {group["id"] for group in super_groups}
    root = parse_pad_loop_sequence(
        root_sequence,
        context="root",
        group_ids=group_ids,
        super_group_ids=super_group_ids,
        field="pad_loop",
    )
    pattern = {"rootSequence": root, "groups": groups, "superGroups": super_groups}
    validate_pad_loop_library(pattern)
    return pattern


def apply_pad_loop_settings(
    track: dict[str, Any],
    *,
    pattern: dict[str, Any] | None,
    enabled: bool | None,
    repeat: bool,
) -> None:
    if pattern is not None:
        validate_pad_loop_library(pattern)
        compiled = compile_pad_loop_items(pattern, pattern.get("rootSequence", []), depth=0)
        track["padLoopPattern"] = pattern
        track["padLoopSequence"] = compiled
    if enabled is not None:
        track["padLoopEnabled"] = enabled
    elif pattern is not None and track.get("padLoopSequence"):
        track["padLoopEnabled"] = True
    if not track.get("padLoopSequence"):
        track["padLoopEnabled"] = False
    track["padLoopRepeat"] = repeat


def resolved_pad_steps(length_beats: int, timing: dict[str, Any]) -> int:
    count = int(length_beats) * int(timing.get("stepsPerBeat", 4))
    if not 1 <= count <= MAX_STEPS_PER_PAD:
        raise OrchestronCliError("pad_step_limit", "A sequencer pad cannot exceed 128 steps.")
    return count


def default_melodic_pad(
    *,
    length_beats: int,
    timing: dict[str, Any],
    scale_root: str,
    scale_type: str,
    mode: str,
) -> dict[str, Any]:
    return {
        "lengthBeats": length_beats,
        "stepCount": resolved_pad_steps(length_beats, timing),
        "steps": [default_step() for _ in range(MAX_STEPS_PER_PAD)],
        "scaleRoot": scale_root,
        "scaleType": scale_type,
        "mode": mode,
    }


def default_drummer_pad(rows: list[dict[str, Any]], *, length_beats: int, timing: dict[str, Any]) -> dict[str, Any]:
    return {
        "lengthBeats": length_beats,
        "stepCount": resolved_pad_steps(length_beats, timing),
        "rows": [
            {
                "rowId": row["id"],
                "steps": [empty_drum_cell() for _ in range(MAX_STEPS_PER_PAD)],
            }
            for row in rows
        ],
    }


def default_controller_pad(*, length_beats: int, timing: dict[str, Any]) -> dict[str, Any]:
    step_count = resolved_pad_steps(length_beats, timing)
    return {
        "lengthBeats": length_beats,
        "stepCount": step_count,
        "keypoints": parse_curve("flat"),
        "steps": normalize_controller_steps(None),
    }


def summarize_device(device: dict[str, Any]) -> dict[str, Any]:
    summary = {
        "id": device.get("id"),
        "name": device.get("name"),
    }
    for key in ("midiChannel", "controllerNumber", "targetChannels", "inputChannel", "targetChannel", "lengthBeats", "stepCount", "enabled"):
        if key in device:
            summary[key] = device[key]
    return summary


def empty_performance_config(*, tempo: int = 120) -> dict[str, Any]:
    timing = default_timing(tempo)
    return {
        "version": CURRENT_CONFIG_VERSION,
        "engineConfig": {},
        "audioGraph": {"routes": [], "masterId": "$master", "insertOwners": {}},
        "mixer": {"strips": {}, "sends": {}},
        "instruments": [],
        "sequencer": {
            "timing": timing,
            "tempoBPM": tempo,
            "meterNumerator": timing["meterNumerator"],
            "meterDenominator": timing["meterDenominator"],
            "stepsPerBeat": timing["stepsPerBeat"],
            "stepCount": 8,
            "arrangerLoopSelection": None,
            "tracks": [],
            "scoreTracks": [],
            "drummerTracks": [],
            "pianoRolls": [],
            "midiControllers": [],
            "controllerSequencers": [],
            "arpeggiators": [],
            "arpeggiatorPresets": [],
        },
    }


def normalize_controller_target_channels(value: Any) -> list[int]:
    channels = sorted({channel for channel in value if type(channel) is int and 1 <= channel <= 16}) if isinstance(value, list) else []
    return channels or list(range(1, 17))


def normalize_controller_steps(raw: Any) -> list[int | None]:
    values = raw if isinstance(raw, list) else []
    return [value if type(value) is int and 0 <= value <= 127 else None
            for value in (values[:128] + [None] * 128)[:128]]


SCORE_TICKS_PER_QUARTER = 20160


def normalize_score_tracks(tracks: Any, timing: dict[str, Any]) -> list[dict[str, Any]]:
    """Normalize sparse Score Sequencers without interpreting composition-score inputs."""
    def integer(value, low, high, field):
        if type(value) is not int or not low <= value <= high:
            raise OrchestronCliError("invalid_score_sequencer", f"{field} must be an integer in {low}..{high}.")
        return value

    if not isinstance(tracks, list) or len(tracks) > 16:
        raise OrchestronCliError("invalid_score_sequencer", "At most 16 Score Sequencers are supported.")
    result, total = [], 0
    for source in tracks:
        if not isinstance(source, dict):
            raise OrchestronCliError("invalid_score_sequencer", "A Score Sequencer must be an object.")
        track = copy.deepcopy(source)
        local_timing = {**timing, **track.get("timing", {}), "tempoBPM": timing.get("tempoBPM", 120)}
        track.setdefault("id", f"score-{uuid4()}")
        track.setdefault("name", f"Score Sequencer {len(result) + 1}")
        track["midiChannel"] = integer(track.get("midiChannel", 1), 1, 16, "midiChannel")
        track["activePad"] = integer(track.get("activePad", 0), 0, 7, "activePad")
        track.setdefault("launchQuantization", "bar")
        if track["launchQuantization"] not in ("bar", "score"):
            raise OrchestronCliError("invalid_score_sequencer", "launchQuantization must be bar or score.")
        track.setdefault("enabled", True)
        track.setdefault("padLoopEnabled", False)
        track.setdefault("padLoopRepeat", True)
        track.setdefault("padLoopPattern", empty_pad_loop_pattern())
        track["timing"] = local_timing
        pads = track.get("pads", [])
        if not isinstance(pads, list) or len(pads) > 8:
            raise OrchestronCliError("invalid_score_sequencer", "A Score Sequencer supports eight pads.")
        normalized = []
        for index in range(8):
            pad = copy.deepcopy(pads[index]) if index < len(pads) else {}
            if not isinstance(pad, dict):
                raise OrchestronCliError("invalid_score_sequencer", "A score pad must be an object.")
            pad["lengthBeats"] = integer(pad.get("lengthBeats", track.get("lengthBeats", local_timing["meterNumerator"] * 4)), 1, 8192, "lengthBeats")
            for key, default in (("scaleRoot", "C"), ("scaleType", "minor"), ("mode", "aeolian")):
                pad.setdefault(key, track.get(key, default))
            validate_melodic_theory(scale_root=pad["scaleRoot"], scale_type=pad["scaleType"], mode=pad["mode"])
            pad["stepCount"] = pad["lengthBeats"] * local_timing["stepsPerBeat"]
            pad["steps"] = []
            notes = pad.setdefault("notes", [])
            if not isinstance(notes, list) or len(notes) > 10000:
                raise OrchestronCliError("invalid_score_sequencer", "A score pad supports at most 10000 notes.")
            ids = set()
            for note in notes:
                if not isinstance(note, dict):
                    raise OrchestronCliError("invalid_score_sequencer", "A score note must be an object.")
                identity = note.get("id")
                if not isinstance(identity, str) or not identity or len(identity) > 128 or identity in ids:
                    raise OrchestronCliError("invalid_score_sequencer", "Score note IDs must be unique nonempty strings, at most 128 characters.")
                ids.add(identity)
                integer(note.get("pitch"), 0, 127, "pitch")
                note["velocity"] = integer(note.get("velocity", 100), 0, 127, "velocity")
                integer(note.get("startTicks"), 0, 8192 * SCORE_TICKS_PER_QUARTER - 1, "startTicks")
                integer(note.get("durationTicks"), 1, 8192 * SCORE_TICKS_PER_QUARTER, "durationTicks")
            total += len(notes)
            normalized.append(pad)
        track["pads"] = normalized
        active = normalized[track["activePad"]]
        for key in ("lengthBeats", "stepCount", "scaleRoot", "scaleType", "mode"):
            track[key] = active[key]
        track["queuedPad"] = track["queuedEnabled"] = None
        result.append(track)
    if total > 50000:
        raise OrchestronCliError("invalid_score_sequencer", "A performance supports at most 50000 score notes.")
    return result


def score_track_runtime(track: dict[str, Any]) -> dict[str, Any]:
    return {
        "track_id": track["id"], "midi_channel": track["midiChannel"],
        "timing": timing_to_runtime(track["timing"]), "length_beats": track["lengthBeats"],
        "active_pad": track["activePad"], "enabled": track["enabled"],
        "launch_quantization": track["launchQuantization"],
        "scale_root": track["scaleRoot"], "scale_type": track["scaleType"], "mode": track["mode"],
        "pad_loop_enabled": track["padLoopEnabled"], "pad_loop_repeat": track["padLoopRepeat"],
        "pad_loop_sequence": compile_pad_loop_sequence(track),
        "pads": [{"pad_index": index, "length_beats": pad["lengthBeats"],
                  "scale_root": pad["scaleRoot"], "scale_type": pad["scaleType"], "mode": pad["mode"],
                  "notes": [{"id": n["id"], "pitch": n["pitch"], "velocity": n["velocity"],
                             "start_ticks": n["startTicks"], "duration_ticks": n["durationTicks"]} for n in pad["notes"]]}
                 for index, pad in enumerate(track["pads"])]}


def ensure_sequencer(config: dict[str, Any]) -> dict[str, Any]:
    sequencer = config.setdefault("sequencer", {})
    timing = sequencer.setdefault("timing", default_timing())
    sequencer.setdefault("tempoBPM", timing.get("tempoBPM", 120))
    sequencer.setdefault("meterNumerator", timing.get("meterNumerator", 4))
    sequencer.setdefault("meterDenominator", timing.get("meterDenominator", 4))
    sequencer.setdefault("stepsPerBeat", timing.get("stepsPerBeat", 4))
    sequencer.setdefault("stepCount", 8)
    sequencer.setdefault("tracks", [])
    sequencer.setdefault("scoreTracks", [])
    sequencer.setdefault("drummerTracks", [])
    sequencer.setdefault("pianoRolls", [])
    sequencer.setdefault("midiControllers", [])
    sequencer.setdefault("controllerSequencers", [])
    for kind in ("midiControllers", "controllerSequencers"):
        for controller in sequencer[kind]:
            if isinstance(controller, dict):
                controller["targetChannels"] = normalize_controller_target_channels(controller.get("targetChannels"))
    from orchestron.song_model import validate_controller_settings

    for index, controller in enumerate(sequencer["controllerSequencers"]):
        if not isinstance(controller, dict):
            continue
        validate_controller_settings(controller, f"sequencer.controllerSequencers[{index}]")
        controller.setdefault("controllerMode", "curve")
        controller.setdefault("resetValue", 0)
        for pad in controller.get("pads", []):
            if isinstance(pad, dict):
                pad["steps"] = normalize_controller_steps(pad.get("steps"))
    sequencer.setdefault("arpeggiators", [])
    sequencer.setdefault("arpeggiatorPresets", [])
    return sequencer


def find_by_id_or_name(items: list[dict[str, Any]], value: str, *, kind: str) -> dict[str, Any]:
    exact_id = [item for item in items if item.get("id") == value]
    if exact_id:
        return exact_id[0]
    key = normalize_name_key(value)
    matches = [item for item in items if normalize_name_key(str(item.get("name", ""))) == key]
    if len(matches) == 1:
        return matches[0]
    if not matches:
        raise OrchestronCliError(
            f"{kind}_not_found",
            f"No {kind} found for '{value}'.",
            retry=[f"Run `orchestron_cli {kind}s list` and retry with an exact ID or name."],
            data={"lookup": value},
        )
    raise OrchestronCliError(
        f"{kind}_ambiguous",
        f"Multiple {kind}s match '{value}'.",
        retry=[f"Retry with one of these exact IDs: {', '.join(str(item.get('id')) for item in matches)}."],
        data={"matches": matches},
    )


def find_by_first_id_or_name(items: list[dict[str, Any]], values: list[str], *, kind: str) -> dict[str, Any]:
    errors: list[str] = []
    for value in values:
        if not value or not value.strip():
            continue
        try:
            return find_by_id_or_name(items, value, kind=kind)
        except OrchestronCliError as exc:
            errors.append(exc.message)
    label = ", ".join(repr(value) for value in values if value and value.strip())
    raise OrchestronCliError(
        f"{kind}_not_found",
        f"No {kind} found for any of: {label}.",
        retry=[f"Run `orchestron_cli {kind}s list` and retry with an exact ID or name."],
        data={"lookup": values, "errors": errors},
    )


def patch_is_always_on(patch: dict[str, Any]) -> bool:
    return bool(patch.get("always_on") is True or patch.get("alwaysOn") is True)


def graph_nodes(graph: dict[str, Any]) -> list[dict[str, Any]]:
    nodes = graph.get("nodes")
    if not isinstance(nodes, list):
        raise OrchestronCliError("invalid_patch_graph", "Patch graph has no valid nodes list.", path="graph.nodes")
    return [node for node in nodes if isinstance(node, dict)]


def graph_connections(graph: dict[str, Any]) -> list[dict[str, Any]]:
    connections = graph.get("connections")
    if not isinstance(connections, list):
        raise OrchestronCliError("invalid_patch_graph", "Patch graph has no valid connections list.", path="graph.connections")
    return [connection for connection in connections if isinstance(connection, dict)]


def graph_audio_port_names(graph: dict[str, Any], *, opcode: str) -> list[str]:
    names: set[str] = set()
    nodes = graph_nodes(graph)
    nodes_by_id = {str(node.get("id")): node for node in nodes if isinstance(node.get("id"), str)}
    connections_by_target: dict[str, list[tuple[str, str]]] = {}
    for connection in graph_connections(graph):
        if connection.get("to_port_id") != "sname":
            continue
        to_node_id = connection.get("to_node_id")
        from_node_id = connection.get("from_node_id")
        from_port_id = connection.get("from_port_id")
        if isinstance(to_node_id, str) and isinstance(from_node_id, str) and isinstance(from_port_id, str):
            connections_by_target.setdefault(to_node_id, []).append((from_node_id, from_port_id))

    for node in nodes:
        if node.get("opcode") != opcode:
            continue
        node_id = node.get("id")
        if not isinstance(node_id, str):
            continue

        connected_names: set[str] = set()
        for source_node_id, source_port_id in connections_by_target.get(node_id, []):
            source_node = nodes_by_id.get(source_node_id)
            if source_port_id == "sout" and source_node and source_node.get("opcode") == "const_s":
                params = source_node.get("params") if isinstance(source_node.get("params"), dict) else {}
                raw_value = params.get("value")
                if isinstance(raw_value, str) and raw_value.strip():
                    connected_names.add(raw_value.strip())

        if connected_names:
            names.update(connected_names)
            continue

        if node_id in connections_by_target:
            continue

        params = node.get("params") if isinstance(node.get("params"), dict) else {}
        raw_name = params.get("sname")
        if isinstance(raw_name, str) and raw_name.strip():
            names.add(raw_name.strip())
    return sorted(names)


def patch_audio_port_names(patch: dict[str, Any], *, opcode: str) -> list[str]:
    list_key = "audio_inlet_names" if opcode == "inleta" else "audio_outlet_names"
    listed = patch.get(list_key)
    if isinstance(listed, list):
        return sorted({str(value).strip() for value in listed if isinstance(value, str) and value.strip()})
    graph = patch.get("graph")
    if isinstance(graph, dict):
        return graph_audio_port_names(graph, opcode=opcode)
    return []


def patch_output_ports(patch: dict[str, Any]) -> list[str]:
    ports = patch_audio_port_names(patch, opcode="outleta")
    if patch.get("has_direct_output") or any(
        node.get("opcode") == "outs" for node in patch.get("graph", {}).get("nodes", [])
    ):
        ports = [*ports, "$direct.left", "$direct.right"]
    return list(dict.fromkeys(ports))


def default_mixer_strip() -> dict[str, Any]:
    return {"gainDb": 0.0, "balance": 0.0, "mute": False, "solo": False}


def mixer_number(value: Any, *, field: str, minimum: float, maximum: float) -> float:
    try:
        number = float(value)
    except (TypeError, ValueError):
        number = float("nan")
    if isinstance(value, bool) or not math.isfinite(number) or not minimum <= number <= maximum:
        raise OrchestronCliError("invalid_mixer_value", f"{field} must be finite and between {minimum} and {maximum}.")
    return number


def mixer_gain(value: Any, *, maximum: float) -> float | None:
    if value is None or value == "silence":
        return None
    return mixer_number(value, field="gainDb", minimum=-60, maximum=maximum)


def route_identity(route: dict[str, Any]) -> tuple:
    return tuple(route.get(key) for key in (
        "sourceId", "sourcePort", "targetId", "targetPort", "kind", "sourceStage", "targetStage",
    ))


def normalize_effect_route_rows(value: Any) -> list[dict[str, str]]:
    if not isinstance(value, list):
        return []
    result: list[dict[str, str]] = []
    seen: set[tuple[str, str]] = set()
    for item in value:
        if not isinstance(item, dict):
            continue
        source_id = item.get("sourceId", item.get("source_id"))
        channel = item.get("channel", item.get("outlet"))
        if not isinstance(source_id, str) or not isinstance(channel, str):
            continue
        key = (source_id.strip(), channel.strip())
        if not key[0] or not key[1] or key in seen:
            continue
        seen.add(key)
        result.append({"sourceId": key[0], "channel": key[1]})
    return result[:64]


def normalize_effect_source_id_rows(value: Any) -> list[str]:
    if not isinstance(value, list):
        return []
    result: list[str] = []
    seen: set[str] = set()
    for item in value:
        if not isinstance(item, str):
            continue
        source_id = item.strip()
        if not source_id or source_id in seen:
            continue
        seen.add(source_id)
        result.append(source_id)
    return result[:16]


def config_instruments(config: dict[str, Any]) -> list[dict[str, Any]]:
    instruments = config.get("instruments")
    if not isinstance(instruments, list):
        raise OrchestronCliError("invalid_instruments", "config.instruments must be a list.", path="config.instruments")
    return [instrument for instrument in instruments if isinstance(instrument, dict)]


def normalize_arpeggiator_pad(raw: dict[str, Any]) -> dict[str, Any]:
    """Canonical v15 musical data, independent of a device's routing and transport."""
    defaults = {
        "lengthBeats": 4, "rate": "1/16", "gateRatio": 0.72, "swing": 0.0,
        "octaves": 1, "pattern": "up", "octaveTraversal": "range", "velocityMode": "input",
        "fixedVelocity": 100, "accentCycle": [], "probability": 1.0, "repeats": 1,
        "humanizeMs": 0.0, "humanizeVelocity": 0, "transpose": 0,
        "scaleQuantize": False, "scaleMode": "off", "scaleRoot": "C",
        "scaleType": "minor", "mode": "aeolian", "rotation": 0, "advanceRests": False,
        "randomSeed": 42622, "randomMode": "repeat",
    }
    pad = {key: copy.deepcopy(raw.get(key, value)) for key, value in defaults.items()}
    if "scaleMode" not in raw:
        pad["scaleMode"] = "source" if raw.get("scaleQuantize") else "off"
    step = {"kind": "next", "notePosition": 1, "velocity": 100, "gateRatio": None,
            "probability": 1.0, "ratchets": 1}
    steps = raw.get("steps")
    if steps is None and raw.get("velocityMode") == "accent" and raw.get("accentCycle"):
        steps = [{"velocity": round(max(1, min(127, value)) / 127 * 100)} for value in raw["accentCycle"]]
        pad.update(velocityMode="fixed", fixedVelocity=127)
    if steps is None:
        steps = [{} for _ in range(16)]
    if not isinstance(steps, list) or not 1 <= len(steps) <= 32:
        raise OrchestronCliError("invalid_arp_steps", "An arpeggiator rhythm needs 1–32 steps.")
    pad["steps"] = [{**step, **item} for item in steps]
    return pad


def normalize_arpeggiator(arp: dict[str, Any], pad_count: int = 8) -> dict[str, Any]:
    pads = arp.get("pads")
    if not pads:
        arp.update(playbackMode="arranger", holdMode="off", restartMode="free", latch=False)
        pads = [normalize_arpeggiator_pad(arp)]
    if not isinstance(pads, list) or len(pads) > pad_count:
        raise OrchestronCliError("invalid_arp_pads", "An arpeggiator supports eight pads.")
    arp["pads"] = [normalize_arpeggiator_pad(pads[index] if index < len(pads) else {}) for index in range(pad_count)]
    for key, value in {"playbackMode": "arranger", "holdMode": "off", "processingMode": "active",
                       "restartMode": "free", "activePad": 0, "padLoopEnabled": True,
                       "padLoopRepeat": True, "launchQuantize": "cycle",
                       "padPresetIds": [arp.get("presetId")] + [None] * 7,
                       "padLoopPattern": {"rootSequence": [{"type": "pad", "padIndex": 0}], "groups": [], "superGroups": []}}.items():
        arp.setdefault(key, value)
    for key in ("heldNotes", "activeNote", "stepIndex", "lastVelocity", "runtimeStatus"):
        arp.pop(key, None)
    return arp


def arpeggiator_runtime_config(arp: dict[str, Any], clip_projection: bool = False) -> dict[str, Any]:
    arp = normalize_arpeggiator(copy.deepcopy(arp), len(arp["pads"]) if clip_projection else 8)
    def wire(value):
        if isinstance(value, list):
            return [wire(item) for item in value]
        if isinstance(value, dict):
            return {re.sub(r"(?<!^)(?=[A-Z])", "_", key).lower(): wire(item) for key, item in value.items()}
        return value
    result = wire({key: arp[key] for key in (
        "playbackMode", "holdMode", "processingMode", "restartMode", "activePad",
        "padLoopEnabled", "padLoopRepeat", "launchQuantize", "pads")})
    result.update(arpeggiator_id=arp.get("id", "arp-1"), enabled=bool(arp.get("enabled", False)),
                  input_channel=int(arp.get("inputChannel", 3)), target_channel=int(arp.get("targetChannel", 1)),
                  pad_loop_sequence=compile_pad_loop_sequence(arp))
    return result


def normalize_samples(config, *, enforce_version=True):
    try:
        return sample_player.canonicalize(config, enforce_version=enforce_version)
    except ValueError as exc:
        raise OrchestronCliError("invalid_sample_map", str(exc)) from exc


def set_authored_version(config: dict[str, Any]) -> None:
    """Derive the minimum format from active features and Undo/Redo together."""
    clips = config.get("sequencer", {}).get("clipArrangement")
    version = clips.get("version") if isinstance(clips, dict) else 0
    if clips is not None and (type(version) is not int or version not in PERFORMANCE_FORMATS):
        raise OrchestronCliError("unsupported_version", "Unsupported clip version.")
    try:
        required = requirements(config, mixer_midi.check_mixer).minimum(version)
    except ValueError as exc:
        raise OrchestronCliError("invalid_mixer", str(exc)) from exc
    instruments = config.get("instruments", [])
    if any(isinstance(i, dict) and "sampleMap" in i for i in instruments):
        required = max(required, 27)
    if any(isinstance(i, dict) and i.get("dx7Banks") for i in instruments):
        required = max(required, 29)
    config["version"] = required


def normalize_performance_config(
    config: dict[str, Any],
    patches: list[dict[str, Any]],
    *, reconcile_mappings: bool = True,
) -> dict[str, Any]:
    if config.get("version", 1) not in range(1, 39):
        raise OrchestronCliError("unsupported_version", "Unsupported performance version.")
    from orchestron.timing_migration import migrate_sequencer_timing
    migrated = migrate_sequencer_timing(config)
    if migrated is not config:
        config.clear()
        config.update(migrated)
    config.setdefault("engineConfig", {})
    normalize_samples(config)
    set_authored_version(config)
    graph = config.setdefault("audioGraph", {"routes": [], "masterId": "$master", "insertOwners": {}})
    graph["masterId"] = graph.get("masterId") or "$master"
    mixer = config.setdefault("mixer", {"strips": {}, "sends": {}})
    mixer.setdefault("strips", {}).setdefault(MASTER, default_mixer_strip())
    mixer.setdefault("sends", {})
    instruments = config_instruments(config)
    if len(instruments) > 64 or len(graph["routes"]) > 1024:
        raise OrchestronCliError("audio_graph_limit", "Maximum: 64 patch instances and 1,024 channel connections.")
    config["instruments"] = instruments
    patches_by_id = {str(patch.get("id")): patch for patch in patches if isinstance(patch.get("id"), str)}
    used_ids: set[str] = set()

    for index, instrument in enumerate(instruments):
        instrument["performanceControllerValues"] = performance_controller_values(instrument.get("performanceControllerValues", {}))
        patch = patches_by_id.get(str(instrument.get("patchId", "")))
        always_on = patch_is_always_on(patch or {})
        channel = 0 if always_on else clamp_int(
            instrument.get("midiChannel", 1),
            1,
            16,
            field=f"config.instruments[{index}].midiChannel",
        )
        instrument["midiChannel"] = channel
        ccs = performance_controller_midi_ccs(instrument.get("performanceControllerMidiCCs", {}))
        if reconcile_mappings and always_on:
            ccs = {}
        elif reconcile_mappings and patch is not None:
            ids = {d["node_id"] for d in patch.get("performance_controllers", [])}
            ccs = {node: cc for node, cc in ccs.items() if node in ids}
        if ccs or "performanceControllerMidiCCs" in instrument:
            instrument["performanceControllerMidiCCs"] = ccs
        raw_id = instrument.get("id")
        assignment_id = raw_id.strip() if isinstance(raw_id, str) else ""
        if not assignment_id or assignment_id in used_ids:
            patch_name = str((patch or {}).get("name") or instrument.get("patchName") or f"rack-{index + 1}")
            if always_on:
                seed = f"always-on-{normalize_name_key(patch_name).replace(' ', '-')}"
            else:
                seed = f"instrument-{channel}"
            assignment_id = seed
            suffix = 2
            while assignment_id in used_ids:
                assignment_id = f"{seed}-{suffix}"
                suffix += 1
        instrument["id"] = assignment_id
        mixer["strips"].setdefault(assignment_id, {"gainDb": 20 * math.log10(clamp_int(instrument.get("level", 10), 1, 10, field="level") / 10), "balance": 0, "mute": False, "solo": False})
        instrument.pop("level", None)
        used_ids.add(assignment_id)
        if patch is not None:
            instrument["patchName"] = patch.get("name", instrument.get("patchName"))

    instruments_by_id = {
        str(instrument["id"]): instrument
        for instrument in instruments
        if isinstance(instrument.get("id"), str)
    }
    for instrument in instruments:
        patch = patches_by_id.get(str(instrument.get("patchId", "")))
        routes = normalize_effect_route_rows(instrument.get("effectRoutes"))
        legacy_source_ids = normalize_effect_source_id_rows(instrument.get("effectSourceIds"))
        if not routes and legacy_source_ids:
            for source_id in legacy_source_ids:
                source = instruments_by_id.get(source_id)
                if source is None:
                    continue
                source_patch = patches_by_id.get(str(source.get("patchId", "")))
                for channel in patch_audio_port_names(source_patch or {}, opcode="outleta"):
                    routes.append({"sourceId": source_id, "channel": channel})
        routes = normalize_effect_route_rows(routes)
        for legacy in routes:
            source = instruments_by_id.get(legacy["sourceId"], {})
            outlets = patch_audio_port_names(patches_by_id.get(str(source.get("patchId", "")), {}), opcode="outleta")
            inlets = patch_audio_port_names(patch or {}, opcode="inleta")
            source_port = legacy["channel"]
            target_port = legacy_audio_inlet(source_port, outlets, inlets)
            if not any(r["sourceId"] == legacy["sourceId"] and r["sourcePort"] == source_port and r["targetId"] == instrument["id"] for r in graph["routes"]):
                row = {"id": str(uuid4()), "sourceId": legacy["sourceId"], "sourcePort": source_port, "targetId": instrument["id"], "targetPort": target_port, "kind": "custom", "sourceStage": "strip", "targetStage": "input"}
                graph["routes"].append(row)
                mixer["sends"][row["id"]] = {"gainDb": 0, "tap": "post"}
        instrument.pop("effectRoutes", None)
        instrument.pop("effectSourceIds", None)
    sequencer = ensure_sequencer(config)
    sequencer["scoreTracks"] = normalize_score_tracks(sequencer["scoreTracks"], sequencer["timing"])
    for track in sequencer.get("tracks", []):
        for pad in [track, *track.get("pads", [])]:
            for step in pad.get("steps", []):
                if not isinstance(step, dict):
                    continue
                if step.get("strumDirection", "off") not in ("off", "up", "down"):
                    raise OrchestronCliError("invalid_strum", "strumDirection must be off, up or down.")
                spread = step.get("strumSpreadPercent", 0)
                if type(spread) is not int or not 0 <= spread <= 100:
                    raise OrchestronCliError("invalid_strum", "strumSpreadPercent must be an integer from 0 through 100.")
    for arp in sequencer.get("arpeggiators", []):
        normalize_arpeggiator(arp)
    for preset in sequencer.get("arpeggiatorPresets", []):
        preset["settings"] = normalize_arpeggiator_pad(preset.get("settings", {}))
    from orchestron.song_history import prepare_instrument_lanes
    prepare_instrument_lanes(config)
    return config


def legacy_audio_inlet(source: str, outlets: list[str], inlets: list[str]) -> str:
    if source in inlets:
        return source
    n = source.lower()
    lower = {p.lower(): p for p in inlets}
    side = "left" if n == "l" or n.endswith("left") or (n.endswith("l") and n[:-1] + "r" in [p.lower() for p in outlets]) else "right" if n == "r" or n.endswith("right") or (n.endswith("r") and n[:-1] + "l" in [p.lower() for p in outlets]) else None
    if side and (side in lower or side[0] in lower):
        return lower.get(side, lower.get(side[0], ""))
    if len(outlets) == len(inlets) and source in outlets:
        return inlets[outlets.index(source)]
    return inlets[0] if inlets else "$missing"


def session_audio_request(config: dict[str, Any]) -> dict[str, Any]:
    body = {"instruments": session_assignments_from_config(config)}
    if "engineConfig" in config:
        body["engine_config"] = config["engineConfig"]
    if "sampleAssets" in config:
        body["sample_assets"] = config["sampleAssets"]
    if "audioGraph" in config:
        body.update(audio_graph=config["audioGraph"], mixer=config.get("mixer", {"strips": {}, "sends": {}}))
    return body


def instrument_by_binding_id(config: dict[str, Any], binding_id: str) -> dict[str, Any]:
    matches = [instrument for instrument in config_instruments(config) if instrument.get("id") == binding_id]
    if len(matches) == 1:
        return matches[0]
    if not matches:
        raise OrchestronCliError(
            "instrument_binding_not_found",
            f"No rack instrument assignment found for binding id '{binding_id}'.",
            retry=["Run `orchestron_cli edit instruments list` and retry with an exact bindingId."],
        )
    raise OrchestronCliError(
        "instrument_binding_ambiguous",
        f"Rack instrument assignment id '{binding_id}' is not unique.",
        retry=["Run `orchestron_cli edit validate` and fix duplicate assignment ids."],
    )


def add_effect_route_to_config(
    config: dict[str, Any],
    patches_by_id: dict[str, dict[str, Any]],
    *,
    source_id: str,
    channel: str,
    target_id: str,
    target_port: str | None = None,
    kind: str = "custom",
) -> dict[str, str]:
    if kind not in {"main", "send", "custom"}:
        raise OrchestronCliError("invalid_route_kind", "Choose main, send, or custom routing.")
    source = instrument_by_binding_id(config, source_id)
    target = {} if target_id == "$master" else instrument_by_binding_id(config, target_id)
    source_patch = patches_by_id.get(str(source.get("patchId", "")))
    target_patch = {"name": "Master", "audio_inlet_names": ["left", "right"]} if target_id == "$master" else patches_by_id.get(str(target.get("patchId", "")))
    if source_patch is None:
        raise OrchestronCliError("unknown_patch", f"Source binding '{source_id}' references an unknown patch.")
    if target_patch is None:
        raise OrchestronCliError("unknown_patch", f"Target binding '{target_id}' references an unknown patch.")
    if not patch_audio_port_names(target_patch, opcode="inleta"):
        raise OrchestronCliError(
            "effect_target_has_no_inlets",
            f"Target binding '{target_id}' patch '{target_patch.get('name')}' has no inleta ports.",
        )
    normalized_channel = channel.strip()
    source_outlets = patch_output_ports(source_patch)
    if normalized_channel not in source_outlets:
        raise OrchestronCliError(
            "effect_source_outlet_not_found",
            f"Source binding '{source_id}' has no output port named '{normalized_channel}'.",
            retry=[f"Use one of: {', '.join(source_outlets) or '(none)'}."],
        )
    inlets = patch_audio_port_names(target_patch, opcode="inleta")
    inlet = target_port or (normalized_channel if normalized_channel in inlets else None)
    if inlet not in inlets:
        raise OrchestronCliError("explicit_inlet_required", "Choose an exact destination with --inlet.", retry=[f"Inlets: {', '.join(inlets)}"])
    if "audioGraph" not in config:
        normalize_performance_config(config, list(patches_by_id.values()))
    graph = config["audioGraph"]
    row = {"id": str(uuid4()), "sourceId": source_id, "sourcePort": normalized_channel, "targetId": target_id, "targetPort": inlet, "kind": kind, "sourceStage": "strip", "targetStage": "input"}
    for existing in graph["routes"]:
        if route_identity(existing) == route_identity(row):
            return existing
    if len(graph["routes"]) >= 1024:
        raise OrchestronCliError("too_many_effect_routes", "Maximum: 1,024 channel connections.")
    edges = []
    replaced = {r["targetId"] for r in graph["routes"] if r.get("targetStage") == "strip"}
    for instrument in config_instruments(config):
        if instrument["id"] not in replaced:
            edges.append(("patch:" + instrument["id"], "strip:" + instrument["id"]))
    for r in [*graph["routes"], row]:
        edges.append((("patch:" if r.get("sourceStage") == "raw" else "strip:") + r["sourceId"], ("strip:" if r.get("targetStage") == "strip" else "patch:") + r["targetId"]))
    adjacency = {}
    for a, b in edges:
        adjacency.setdefault(a, set()).add(b)
    visiting, visited = set(), set()
    def visit(node):
        if node in visiting:
            raise OrchestronCliError("effect_route_loop", "Effect routing would create an audio feedback loop.")
        if node in visited:
            return
        visiting.add(node)
        for dest in adjacency.get(node, set()):
            visit(dest)
        visiting.remove(node)
        visited.add(node)
    for node in adjacency:
        visit(node)
    graph["routes"].append(row)
    if kind == "send":
        config.setdefault("mixer", {}).setdefault("sends", {})[row["id"]] = {"gainDb": None, "tap": "post"}
    return row


def remove_audio_routes(config: dict[str, Any], route_ids: set[str]) -> None:
    config["audioGraph"]["routes"] = [r for r in config["audioGraph"]["routes"] if r["id"] not in route_ids]
    for route_id in route_ids:
        config.get("mixer", {}).get("sends", {}).pop(route_id, None)


def remove_effect_route_from_config(
    config: dict[str, Any],
    *,
    source_id: str,
    channel: str,
    target_id: str,
) -> bool:
    if "audioGraph" in config:
        graph = config["audioGraph"]
        removed = [r for r in graph["routes"] if r["sourceId"] == source_id and r["sourcePort"] == channel.strip() and r["targetId"] == target_id]
        graph["routes"] = [r for r in graph["routes"] if r not in removed]
        for row in removed:
            config.get("mixer", {}).get("sends", {}).pop(row["id"], None)
        return bool(removed)
    target = instrument_by_binding_id(config, target_id)
    routes = normalize_effect_route_rows(target.get("effectRoutes"))
    target["effectRoutes"] = [r for r in routes if (r["sourceId"], r["channel"]) != (source_id, channel.strip())]
    target["effectSourceIds"] = source_ids_from_routes(target["effectRoutes"])
    return len(routes) != len(target["effectRoutes"])


def clear_effect_routes_for_target(config: dict[str, Any], *, target_id: str) -> int:
    if "audioGraph" in config:
        rows = [r for r in config["audioGraph"]["routes"] if r["targetId"] == target_id]
        for row in rows:
            remove_effect_route_from_config(config, source_id=row["sourceId"], channel=row["sourcePort"], target_id=target_id)
        return len(rows)
    target = instrument_by_binding_id(config, target_id)
    count = len(target.get("effectRoutes", []))
    target["effectRoutes"] = []
    target["effectSourceIds"] = []
    return count


def session_assignments_from_config(config: dict[str, Any]) -> list[dict[str, Any]]:
    assignments = []
    for instrument in config_instruments(config):
        row = {
            "id": instrument.get("id"),
            "patch_id": instrument.get("patchId"),
            "midi_channel": int(instrument.get("midiChannel", 1)),
            "performance_controller_values": performance_controller_values(instrument.get("performanceControllerValues", {})),
            "performance_controller_midi_ccs": performance_controller_midi_ccs(instrument.get("performanceControllerMidiCCs", {})),
        }
        if instrument.get("dx7Banks"):
            row["dx7_banks"] = instrument["dx7Banks"]
        if "sampleMap" in instrument:
            row["sample_map"] = sample_player.wire_map(instrument["sampleMap"])
        if "audioGraph" not in config:
            routes = normalize_effect_route_rows(instrument.get("effectRoutes"))
            row["effect_source_ids"] = source_ids_from_routes(routes)
            row["effect_routes"] = [{"source_id": r["sourceId"], "channel": r["channel"]} for r in routes]
        assignments.append(row)
    return assignments


def next_graph_node_id(used_ids: set[str], seed: str) -> str:
    clean_seed = re.sub(r"[^A-Za-z0-9_:-]+", "_", seed).strip("_") or "node"
    candidate = clean_seed
    index = 2
    while candidate in used_ids:
        candidate = f"{clean_seed}_{index}"
        index += 1
    used_ids.add(candidate)
    return candidate


def graph_with_direct_outs_replaced_by_outletas(graph: dict[str, Any]) -> tuple[dict[str, Any], bool]:
    next_graph = copy.deepcopy(graph)
    nodes = graph_nodes(next_graph)
    connections = graph_connections(next_graph)
    outs_nodes = [node for node in nodes if node.get("opcode") == "outs"]
    if not outs_nodes:
        return next_graph, False

    used_ids = {str(node.get("id")) for node in nodes if isinstance(node.get("id"), str)}
    removed_node_ids = {str(node.get("id")) for node in outs_nodes if isinstance(node.get("id"), str)}
    formulas = read_input_formula_map(next_graph.get("ui_layout", {}) if isinstance(next_graph.get("ui_layout"), dict) else {})

    for target_key in list(formulas):
        target_node_id, _target_port_id = parse_target_port_ref(target_key, field="target")
        if target_node_id in removed_node_ids:
            formulas.pop(target_key, None)

    def inbound_source(outs_node: dict[str, Any], port_id: str) -> dict[str, str]:
        outs_node_id = outs_node.get("id")
        matches = [
            connection
            for connection in connections
            if connection.get("to_node_id") == outs_node_id
            and connection.get("to_port_id") == port_id
            and isinstance(connection.get("from_node_id"), str)
            and isinstance(connection.get("from_port_id"), str)
        ]
        if not matches:
            raise OrchestronCliError(
                "direct_outs_missing_input",
                f"Cannot replace outs node '{outs_node_id}': input '{port_id}' has no source connection.",
                path="graph.connections",
                retry=["Connect both outs inputs before converting the patch for the standard effect matrix."],
            )
        source = matches[0]
        return {"from_node_id": source["from_node_id"], "from_port_id": source["from_port_id"]}

    def node_position(node: dict[str, Any], y_offset: int) -> dict[str, float]:
        raw_position = node.get("position") if isinstance(node.get("position"), dict) else {}
        x = float(raw_position.get("x", 0)) + 180.0
        y = float(raw_position.get("y", 0)) + float(y_offset)
        return {"x": x, "y": y}

    new_nodes: list[dict[str, Any]] = []
    new_connections: list[dict[str, Any]] = []
    for outs_node in outs_nodes:
        left_source = inbound_source(outs_node, "left")
        right_source = inbound_source(outs_node, "right")
        specs = [
            ("dryl", left_source, -90, False),
            ("sendl", left_source, -30, True),
            ("dryr", right_source, 30, False),
            ("sendr", right_source, 90, True),
        ]
        for label, source, y_offset, scale_send in specs:
            outleta_id = next_graph_node_id(used_ids, f"{outs_node.get('id', 'outs')}_{label}")
            new_nodes.append(
                {
                    "id": outleta_id,
                    "opcode": "outleta",
                    "params": {"sname": label},
                    "position": node_position(outs_node, y_offset),
                }
            )
            new_connections.append(
                {
                    "from_node_id": source["from_node_id"],
                    "from_port_id": source["from_port_id"],
                    "to_node_id": outleta_id,
                    "to_port_id": "asignal",
                }
            )
            if scale_send:
                formulas[formula_target_key(outleta_id, "asignal")] = {
                    "expression": DIRECT_OUT_SEND_GAIN_EXPRESSION,
                    "inputs": [
                        {
                            "token": "in1",
                            "from_node_id": source["from_node_id"],
                            "from_port_id": source["from_port_id"],
                        }
                    ],
                }

    next_graph["nodes"] = [node for node in nodes if node.get("id") not in removed_node_ids] + new_nodes
    next_graph["connections"] = [
        connection for connection in connections if connection.get("to_node_id") not in removed_node_ids
    ] + new_connections
    ui_layout = next_graph.get("ui_layout")
    if not isinstance(ui_layout, dict):
        ui_layout = {}
    next_graph["ui_layout"] = write_input_formula_map(ui_layout, formulas)
    return next_graph, True


def source_ids_from_routes(routes: list[dict[str, str]]) -> list[str]:
    result: list[str] = []
    seen: set[str] = set()
    for route in routes:
        source_id = route["sourceId"]
        if source_id in seen:
            continue
        seen.add(source_id)
        result.append(source_id)
    return result[:16]


def ensure_standard_effect_binding(
    instruments: list[dict[str, Any]],
    *,
    binding_id: str,
    patch: dict[str, Any],
    insert_owners: dict[str, str],
) -> dict[str, Any]:
    preferred = next((i for i in instruments if i["id"] == binding_id), None)
    if preferred and (preferred["patchId"] != patch["id"] or preferred["id"] in insert_owners):
        raise OrchestronCliError("standard_binding_conflict", f"Binding '{binding_id}' is already used by another patch or an insert.",
            retry=["Configure explicit routes for the intended effect instances."])
    matches = [i for i in instruments if i["patchId"] == patch["id"] and i["id"] not in insert_owners]
    if not preferred and len(matches) > 1:
        raise OrchestronCliError("ambiguous_standard_effect", f"Multiple rack instances use '{patch['name']}'.",
            retry=["Configure explicit routes using the intended binding IDs."])
    if preferred or matches:
        return preferred or matches[0]
    binding = {
        "id": binding_id,
        "patchId": patch["id"],
        "patchName": patch["name"],
        "midiChannel": 0,
        "performanceControllerValues": {},
    }
    instruments.append(binding)
    return binding


def main_stereo_ports(patch: dict[str, Any], *, direction: str) -> list[str]:
    ports = patch_output_ports(patch) if direction == "output" else patch_audio_port_names(patch, opcode="inleta")
    interface = patch.get("audio_interface") or patch.get("graph", {}).get("audio_interface") or {}
    selected = interface.get("mainOutput" if direction == "output" else "mainInput")
    if selected:
        group = next((g for g in interface.get("groups", []) if g.get("id") == selected and g.get("direction") == direction), {})
        members = group.get("ports", [])
        if group.get("layout") == "stereo" and len(members) == 2 and all(p in ports for p in members):
            return members
    else:
        lower = {p.lower(): p for p in ports}
        dry = ["dryl", "dryr"]
        if direction == "output" and all(p in lower for p in dry):
            return [lower[p] for p in dry]
        pairs = [pair for pair in (("left", "right"), ("l", "r"), ("$direct.left", "$direct.right"))
                 if all(p in lower for p in pair)]
        if len(pairs) == 1:
            return [lower[p] for p in pairs[0]]
    raise OrchestronCliError("ambiguous_stereo_ports", f"Patch '{patch.get('name')}' needs an unambiguous main stereo {direction}.",
        retry=["Declare a main stereo audio-interface group, or use `edit routes add` with exact ports."])


def resolve_standard_patch(
    client: ApiClient,
    patches: list[dict[str, Any]],
    refs: list[str],
    *,
    role: str,
) -> dict[str, Any]:
    ref = find_by_first_id_or_name(patches, refs, kind="patch")
    patch = client.get(f"/patches/{parse.quote(str(ref['id']))}")
    if not patch_is_always_on(patch):
        raise OrchestronCliError(
            "standard_patch_not_always_on",
            f"Standard {role} patch '{patch.get('name')}' is not marked always_on.",
            path="patch.always_on",
            retry=["Use an always-on patch, or mark the selected patch as Always On in Orchestron."],
        )
    return patch


def ensure_standard_effect_matrix(
    config: dict[str, Any],
    client: ApiClient,
    *,
    reverb_patch_ref: str = STANDARD_REVERB_PATCH_NAME,
    compressor_patch_ref: str = STANDARD_COMPRESSOR_PATCH_NAME,
    speaker_patch_ref: str | None = None,
    send_gain_db: Any = None,
    merge: bool = False,
) -> dict[str, Any]:
    if speaker_patch_ref is not None:
        raise OrchestronCliError("obsolete_speaker_option", "--speaker-patch is obsolete; this preset outputs to the built-in Master.",
            retry=["Omit --speaker-patch. Use explicit routes for a custom output processor."])
    send_gain = mixer_gain(send_gain_db, maximum=6)
    patches = client.get("/patches")
    candidate = normalize_performance_config(copy.deepcopy(config), patches)
    graph, mixer = candidate["audioGraph"], candidate["mixer"]
    graph["masterId"] = MASTER
    reverb_patch = resolve_standard_patch(client, patches, [reverb_patch_ref], role="reverb")
    compressor_patch = resolve_standard_patch(client, patches, [compressor_patch_ref], role="compressor")
    if reverb_patch["id"] == compressor_patch["id"]:
        raise OrchestronCliError("duplicate_standard_effect", "Choose separate reverb and compressor patches.")
    reverb = ensure_standard_effect_binding(candidate["instruments"], binding_id=STANDARD_REVERB_BINDING_ID,
        patch=reverb_patch, insert_owners=graph["insertOwners"])
    compressor = ensure_standard_effect_binding(candidate["instruments"], binding_id=STANDARD_COMPRESSOR_BINDING_ID,
        patch=compressor_patch, insert_owners=graph["insertOwners"])
    for binding in (reverb, compressor):
        mixer["strips"].setdefault(binding["id"], default_mixer_strip())
    details = {p["id"]: p for p in patches}
    details.update({p["id"]: p for p in (reverb_patch, compressor_patch)})
    reverb_inputs = main_stereo_ports(reverb_patch, direction="input")
    compressor_inputs = main_stereo_ports(compressor_patch, direction="input")
    reverb_outputs = main_stereo_ports(reverb_patch, direction="output")
    compressor_outputs = main_stereo_ports(compressor_patch, direction="output")
    source_bindings = []
    desired = []

    def connect(source_id, outputs, target_id, inputs, kind):
        for outlet, inlet in zip(outputs, inputs, strict=True):
            desired.append({"sourceId": source_id, "sourcePort": outlet, "targetId": target_id,
                            "targetPort": inlet, "kind": kind, "sourceStage": "strip", "targetStage": "input"})

    for binding in candidate["instruments"]:
        if binding["id"] in graph["insertOwners"] or binding["id"] in {reverb["id"], compressor["id"]}:
            continue
        patch = details.get(binding["patchId"])
        if patch is None:
            raise OrchestronCliError("unknown_patch", f"Unknown patch for binding '{binding['id']}'.")
        if binding["midiChannel"] == 0 and patch_audio_port_names(patch, opcode="inleta"):
            continue
        # Full graphs support older backends without list-item audio metadata.
        patch = {**patch, **client.get(f"/patches/{parse.quote(binding['patchId'])}")}
        details[binding["patchId"]] = patch
        outputs = main_stereo_ports(patch, direction="output")
        source_bindings.append(binding)
        connect(binding["id"], outputs, compressor["id"], compressor_inputs, "main")
        connect(binding["id"], outputs, reverb["id"], reverb_inputs, "send")
    connect(reverb["id"], reverb_outputs, compressor["id"], compressor_inputs, "main")
    connect(compressor["id"], compressor_outputs, MASTER, ["left", "right"], "main")

    wanted = {route_identity(r) for r in desired}
    main_sources = {(r["sourceId"], r["sourcePort"]) for r in desired if r["kind"] == "main"}
    effect_targets = {reverb["id"], compressor["id"]}
    removed_ids = set()
    for route in graph["routes"]:
        if route_identity(route) in wanted:
            continue
        replaces_main = (route["kind"] == "main" and route["sourceStage"] == "strip"
                         and (route["sourceId"], route["sourcePort"]) in main_sources)
        replaces_custom = (not merge and route["kind"] == "custom" and route["targetStage"] == "input"
                           and route["targetId"] in effect_targets)
        if replaces_main or replaces_custom:
            removed_ids.add(route["id"])
    remove_audio_routes(candidate, removed_ids)
    previous_ids = {r["id"] for r in graph["routes"]}
    for desired_route in desired:
        route = add_effect_route_to_config(candidate, details, source_id=desired_route["sourceId"],
            channel=desired_route["sourcePort"], target_id=desired_route["targetId"],
            target_port=desired_route["targetPort"], kind=desired_route["kind"])
        if route["kind"] == "send" and route["id"] not in previous_ids:
            mixer["sends"][route["id"]] = {"gainDb": send_gain, "tap": "post"}

    validation = client.post("/sessions/validate-instruments", session_audio_request(candidate))
    config.clear()
    config.update(candidate)
    return {
        "sourceInstruments": len(source_bindings),
        "convertedSources": [],
        "masterId": MASTER,
        "standardEffects": [
            {"role": role, "bindingId": binding["id"], "patchId": binding["patchId"],
             "routes": sum(r["targetId"] == binding["id"] for r in graph["routes"])}
            for role, binding in (("reverb", reverb), ("compressor", compressor))
        ],
        "warnings": validation.get("diagnostics", []),
    }


def suggest_unique_name(base_name: str, taken: set[str]) -> str:
    seed = base_name.strip() or "Imported"
    candidate = f"{seed} Copy"
    index = 2
    while normalize_name_key(candidate) in taken:
        candidate = f"{seed} Copy {index}"
        index += 1
    return candidate


def is_patch_definition(raw: Any) -> bool:
    return isinstance(raw, dict) and isinstance(raw.get("sourcePatchId"), str) and isinstance(raw.get("graph"), dict)


def is_performance_export(raw: Any) -> bool:
    return isinstance(raw, dict) and raw.get("format") == "orchestron.performance" and isinstance(raw.get("performance"), dict)


def exported_patch_name(definition: dict[str, Any]) -> str:
    return str(definition.get("name") or "Imported Patch").strip() or "Imported Patch"


def exported_performance_name(exported: dict[str, Any]) -> str:
    perf = exported.get("performance") if isinstance(exported.get("performance"), dict) else {}
    return str(perf.get("name") or "Imported Performance").strip() or "Imported Performance"


def extract_patch_definitions(raw: Any) -> list[dict[str, Any]]:
    if is_patch_definition(raw):
        return [raw]
    if is_performance_export(raw):
        defs = raw.get("patch_definitions", [])
        return [entry for entry in defs if is_patch_definition(entry)] if isinstance(defs, list) else []
    return []


def conflict_action(
    *,
    kind: str,
    name: str,
    existing: dict[str, Any] | None,
    on_conflict: str,
    taken: set[str],
) -> tuple[str, str | None]:
    if existing is None:
        return "create", name
    if on_conflict == "fail":
        raise OrchestronCliError(
            f"{kind}_conflict",
            f"{kind.title()} '{name}' already exists.",
            retry=[
                f"Retry with --on-conflict overwrite to replace the existing {kind}.",
                f"Retry with --on-conflict skip to keep the existing {kind}.",
                "Retry with --on-conflict rename to import as a copy.",
            ],
            data={"existing": existing},
        )
    if on_conflict == "overwrite":
        return "update", name
    if on_conflict == "skip":
        return "skip", None
    if on_conflict == "rename":
        return "create", suggest_unique_name(name, taken)
    if on_conflict == "prompt":
        if not sys.stdin.isatty():
            raise OrchestronCliError(
                f"{kind}_conflict_noninteractive",
                f"{kind.title()} '{name}' already exists and prompting is unavailable.",
                retry=[
                    "Retry with --on-conflict overwrite, skip, rename, or fail.",
                    "Use --json for machine-readable conflict details.",
                ],
                data={"existing": existing},
            )
        while True:
            answer = input(f"{kind.title()} '{name}' exists. [o]verwrite, [s]kip, [r]ename? ").strip().lower()
            if answer in {"o", "overwrite"}:
                return "update", name
            if answer in {"s", "skip"}:
                return "skip", None
            if answer in {"r", "rename"}:
                suggested = suggest_unique_name(name, taken)
                renamed = input(f"New name [{suggested}]: ").strip() or suggested
                return "create", renamed
    raise OrchestronCliError("invalid_conflict_mode", f"Unsupported conflict mode: {on_conflict}")


NOTE_RE = re.compile(r"^([A-Ga-g])([#b]?)(-?\d+)$")
NOTE_WITH_SUFFIX_RE = re.compile(r"^([A-Ga-g][#b]?-?\d+)(.*)$")
EXPLICIT_STEP_RE = re.compile(r"^s(\d+)=(.+?)(?:/(\d+)s)?$")
ROMAN_RE = re.compile(r"^([b#]*)([ivIV]+)(.*)$")


def note_name_to_midi(value: str) -> int:
    match = NOTE_RE.match(value.strip())
    if not match:
        raise OrchestronCliError(
            "invalid_note",
            f"Invalid MIDI note name '{value}'.",
            retry=["Use note names with octave, for example C3, Eb4, F#2."],
        )
    letter, accidental, octave_text = match.groups()

    octave = int(octave_text)
    midi = (octave + 1) * 12 + SCALE_ROOTS[letter.upper()][0] + {"#": 1, "b": -1, "": 0}[accidental]
    if midi < 0 or midi > 127:
        raise OrchestronCliError(
            "note_out_of_range",
            f"Note '{value}' resolves to MIDI {midi}, outside 0..127.",
            retry=["Choose an octave that keeps the note inside MIDI 0..127."],
        )
    return midi


def midi_to_note_name(midi: int, *, prefer_flats: bool = False, octave: int | None = None) -> str:
    midi = max(0, min(127, int(midi)))
    names = FLAT_NAMES if prefer_flats else SHARP_NAMES
    resolved_octave = midi // 12 - 1 if octave is None else octave
    return f"{names[midi % 12]}{resolved_octave}"


def normalize_chord_label(value: str) -> str:
    if value in CHORD_INTERVALS:
        return value
    if value in CHORD_ALIASES:
        return CHORD_ALIASES[value]
    lowered = value.strip().lower()
    if lowered in CHORD_ALIASES:
        return CHORD_ALIASES[lowered]
    raise OrchestronCliError(
        "unsupported_chord",
        f"Unsupported chord label '{value}'.",
        retry=[
            "Use one of: " + ", ".join(CHORD_INTERVALS.keys()) + ".",
            "Use aliases such as m7, min7, maj7, or 7 for dom7.",
        ],
    )


def parse_note_chord(token: str) -> tuple[int, str]:
    token = token.strip()
    if ":" in token:
        note_text, chord_text = token.split(":", 1)
        return note_name_to_midi(note_text), normalize_chord_label(chord_text)
    match = NOTE_WITH_SUFFIX_RE.match(token)
    if not match:
        raise OrchestronCliError(
            "invalid_note_chord",
            f"Invalid note/chord token '{token}'.",
            retry=["Use C3, C3:min7, C3m7, F#2:dom7, or Bb4:maj7."],
        )
    note_text, suffix = match.groups()
    return note_name_to_midi(note_text), normalize_chord_label(suffix)


def apply_event_to_steps(
    steps: list[dict[str, Any]],
    *,
    at_step: int,
    note: int,
    chord: str,
    duration_steps: int,
    velocity: int,
) -> None:
    if at_step < 0 or at_step >= len(steps):
        raise OrchestronCliError(
            "step_out_of_range",
            f"Step {at_step} is outside the editable pad capacity 0..{len(steps) - 1}.",
            path=f"steps[{at_step}]",
        )
    steps[at_step] = {"note": note, "chord": chord, "hold": False, "velocity": velocity}
    for step_index in range(at_step + 1, min(len(steps), at_step + max(1, duration_steps))):
        steps[step_index] = {"note": None, "chord": "none", "hold": True, "velocity": velocity}


def apply_explicit_steps(steps: list[dict[str, Any]], pattern: str, *, velocity: int) -> None:
    if not pattern.strip():
        return
    for raw_token in pattern.split():
        match = EXPLICIT_STEP_RE.match(raw_token)
        if not match:
            raise OrchestronCliError(
                "invalid_step_token",
                f"Invalid explicit step token '{raw_token}'.",
                retry=["Use tokens like s0=C3:min7/4s, s4=F3:dom7, or s8=Bb2:maj7/2s."],
            )
        at_step = int(match.group(1))
        note, chord = parse_note_chord(match.group(2))
        duration = int(match.group(3) or "1")
        apply_event_to_steps(steps, at_step=at_step, note=note, chord=chord, duration_steps=duration, velocity=velocity)


def apply_grid_pattern(steps: list[dict[str, Any]], pattern: str, *, velocity: int) -> None:
    if not pattern.strip():
        return
    for index, token in enumerate(pattern.split()):
        if index >= len(steps):
            raise OrchestronCliError(
                "grid_pattern_too_long",
                f"Grid pattern has more than {len(steps)} steps.",
                retry=["Use --length-beats or --steps-per-beat to increase the active pad length, or shorten the pattern."],
            )
        if token == ".":
            steps[index] = default_step()
            continue
        if token == "_":
            steps[index] = {"note": None, "chord": "none", "hold": True, "velocity": velocity}
            continue
        note, chord = parse_note_chord(token)
        steps[index] = {"note": note, "chord": chord, "hold": False, "velocity": velocity}


def chord_notes(note: int | None, chord: str) -> int | list[int] | None:
    if note is None:
        return None
    intervals = CHORD_INTERVALS[normalize_chord_label(chord)]
    notes = sorted({max(0, min(127, int(note) + interval)) for interval in intervals})
    if not notes:
        return None
    if len(notes) == 1:
        return notes[0]
    return notes


def next_track_id(existing: list[dict[str, Any]], prefix: str) -> str:
    used = {str(item.get("id")) for item in existing}
    index = len(existing) + 1
    candidate = f"{prefix}-{index}"
    while candidate in used:
        index += 1
        candidate = f"{prefix}-{index}"
    return candidate


def validate_melodic_theory(*, scale_root: str, scale_type: str, mode: str) -> None:
    if scale_root not in SCALE_ROOTS:
        raise OrchestronCliError("invalid_scale_root", f"Unsupported scale root '{scale_root}'.")
    if scale_type not in SCALE_TYPES:
        raise OrchestronCliError("invalid_scale_type", f"Unsupported scale type '{scale_type}'.")
    if mode not in MODE_INTERVALS:
        raise OrchestronCliError("invalid_mode", f"Unsupported mode '{mode}'.")


def merge_pad_definitions(
    definitions: list[dict[str, Any]],
    *,
    base: dict[str, Any],
    pattern_fields: tuple[str, ...],
) -> dict[int, dict[str, Any]]:
    merged: dict[int, dict[str, Any]] = {}
    defined_pattern_fields: dict[int, set[str]] = {}
    for definition_index, definition in enumerate(definitions):
        pad_index = parse_internal_pad_index(definition.get("pad_index", base.get("pad_index", 0)), field=f"pad_definitions[{definition_index}].pad_index")
        current = merged.setdefault(pad_index, {**base, "pad_index": pad_index})
        provided = defined_pattern_fields.setdefault(pad_index, set())
        for key, value in definition.items():
            if key == "pad_index" or value is None:
                continue
            if key in pattern_fields and key in provided:
                raise OrchestronCliError(
                    "duplicate_pad_pattern",
                    f"Pad {pad_index + 1} defines {key} more than once.",
                    path=f"pad_definitions[{definition_index}].{key}",
                )
            if key in pattern_fields:
                provided.add(key)
            current[key] = value
    return merged


def configured_melodic_pad(definition: dict[str, Any], *, timing: dict[str, Any]) -> dict[str, Any]:
    length_beats = parse_int_range(definition.get("length_beats", 4), 1, 16, field="length_beats")
    scale_root = str(definition.get("scale_root", "C"))
    scale_type = str(definition.get("scale_type", "minor"))
    mode = str(definition.get("mode", "aeolian"))
    validate_melodic_theory(scale_root=scale_root, scale_type=scale_type, mode=mode)
    pad = default_melodic_pad(
        length_beats=length_beats,
        timing=timing,
        scale_root=scale_root,
        scale_type=scale_type,
        mode=mode,
    )
    velocity = parse_int_range(definition.get("velocity", 100), 1, 127, field="velocity")
    if definition.get("steps_pattern"):
        apply_explicit_steps(pad["steps"], str(definition["steps_pattern"]), velocity=velocity)
    if definition.get("grid_pattern"):
        apply_grid_pattern(pad["steps"], str(definition["grid_pattern"]), velocity=velocity)
    return pad


def add_melodic_track_to_config(
    config: dict[str, Any],
    *,
    channel: int,
    name: str | None,
    length_beats: int,
    scale_root: str,
    scale_type: str,
    mode: str,
    enabled: bool,
    steps_pattern: str | None,
    grid_pattern: str | None,
    velocity: int,
    active_pad: int = 0,
    pad_definitions: list[dict[str, Any]] | None = None,
    pad_loop_pattern: dict[str, Any] | None = None,
    pad_loop_enabled: bool | None = None,
    pad_loop_repeat: bool = False,
    timing_override: dict[str, Any] | None = None,
) -> dict[str, Any]:
    validate_melodic_theory(scale_root=scale_root, scale_type=scale_type, mode=mode)
    active_pad = parse_internal_pad_index(active_pad, field="active_pad")
    sequencer = ensure_sequencer(config)
    timing = copy.deepcopy(timing_override or sequencer.get("timing") or default_timing())
    tracks = sequencer.setdefault("tracks", [])
    track_id = next_track_id(tracks, "voice")
    pads = [
        default_melodic_pad(
            length_beats=length_beats,
            timing=timing,
            scale_root=scale_root,
            scale_type=scale_type,
            mode=mode,
        )
        for _ in range(DEFAULT_PAD_COUNT)
    ]
    definitions = []
    if steps_pattern or grid_pattern:
        definitions.append(
            {
                "pad_index": active_pad,
                "length_beats": length_beats,
                "scale_root": scale_root,
                "scale_type": scale_type,
                "mode": mode,
                "steps_pattern": steps_pattern,
                "grid_pattern": grid_pattern,
                "velocity": velocity,
            }
        )
    definitions.extend(pad_definitions or [])
    merged = merge_pad_definitions(
        definitions,
        base={
            "pad_index": active_pad,
            "length_beats": length_beats,
            "scale_root": scale_root,
            "scale_type": scale_type,
            "mode": mode,
            "velocity": velocity,
            "steps_pattern": None,
            "grid_pattern": None,
        },
        pattern_fields=("steps_pattern", "grid_pattern"),
    )
    for pad_index, definition in merged.items():
        pads[pad_index] = configured_melodic_pad(definition, timing=timing)
    active_pad_state = pads[active_pad]
    track = {
        "id": track_id,
        "name": name or f"Melodic Sequencer {len(tracks) + 1}",
        "midiChannel": channel,
        "timing": timing,
        "lengthBeats": active_pad_state["lengthBeats"],
        "stepCount": active_pad_state["stepCount"],
        "syncToTrackId": None,
        "scaleRoot": active_pad_state["scaleRoot"],
        "scaleType": active_pad_state["scaleType"],
        "mode": active_pad_state["mode"],
        "activePad": active_pad,
        "queuedPad": None,
        "padLoopEnabled": False,
        "padLoopRepeat": True,
        "padLoopSequence": [],
        "padLoopPattern": empty_pad_loop_pattern(),
        "pads": pads,
        "enabled": enabled,
        "queuedEnabled": None,
    }
    apply_pad_loop_settings(track, pattern=pad_loop_pattern, enabled=pad_loop_enabled, repeat=pad_loop_repeat)
    tracks.append(track)
    return track


def default_drum_rows() -> list[dict[str, Any]]:
    names = ["kick", "snare", "closed_hat", "open_hat", "clap", "low_tom", "ride", "crash"]
    return [{"id": f"drum-row-{index + 1}", "key": GM_DRUMS[name]} for index, name in enumerate(names)]


def empty_drum_cell() -> dict[str, Any]:
    return {"active": False, "velocity": 100, "timingOffsetPercent": 0}


def parse_drum_hits(value: str, *, field: str) -> list[dict[str, int]]:
    """CLI notation: MIDI_KEY@ZERO_BASED_STEP:VELOCITY, separated by spaces."""
    hits = []
    for index, token in enumerate(value.split()):
        match = re.fullmatch(r"(\d+)@(\d+):(\d+)", token)
        if match is None:
            raise OrchestronCliError(
                "invalid_drum_hit", "Use space-separated KEY@STEP:VELOCITY hits, e.g. '36@0:115 38@4:90'.",
                path=f"{field}[{index}]",
            )
        key, at_step, velocity = map(int, match.groups())
        hits.append({"key": key, "at_step": at_step, "velocity": velocity})
    return hits


def validate_drum_hits(value: Any, *, step_count: int, field: str) -> list[dict[str, int]]:
    if not isinstance(value, list):
        raise OrchestronCliError("invalid_drum_hits", "hits must be a list of key/at_step/velocity objects.", path=field)
    result = []
    seen = set()
    for index, hit in enumerate(value):
        path = f"{field}[{index}]"
        if not isinstance(hit, dict) or set(hit) - {"key", "at_step", "velocity"}:
            raise OrchestronCliError("invalid_drum_hit", "A hit accepts only key, at_step and velocity.", path=path)
        key = score_integer(hit.get("key"), 0, 127, field=f"{path}.key")
        at_step = score_integer(hit.get("at_step"), 0, step_count - 1, field=f"{path}.at_step")
        velocity = score_integer(hit.get("velocity", 100), 1, 127, field=f"{path}.velocity")
        if (key, at_step) in seen:
            raise OrchestronCliError("duplicate_drum_hit", "Each drum key can have only one hit per step; use ratchets for rolls.", path=path)
        seen.add((key, at_step))
        result.append({"key": key, "at_step": at_step, "velocity": velocity})
    return result


def drum_groove_hits(groove: str, step_count: int) -> dict[str, list[tuple[int, int]]]:
    if groove == "four_on_floor":
        return {
            "kick": [(0, 115), (4, 108), (8, 112), (12, 108)],
            "closed_hat": [(i, 78 if i % 4 else 92) for i in range(0, step_count, 2)],
        }
    if groove == "half_time":
        return {
            "kick": [(0, 116), (6, 96), (10, 94)],
            "snare": [(8, 118)],
            "closed_hat": [(i, 76 if i % 4 else 90) for i in range(0, step_count, 2)],
        }
    if groove == "breakbeat":
        return {
            "kick": [(0, 118), (3, 88), (10, 104)],
            "snare": [(4, 116), (12, 120)],
            "closed_hat": [(i, 72 if i % 4 else 88) for i in range(0, step_count, 2)],
            "open_hat": [(14, 78)],
        }
    if groove == "electro":
        return {
            "kick": [(0, 116), (7, 98), (10, 106)],
            "snare": [(4, 112), (12, 116)],
            "clap": [(4, 86), (12, 92)],
            "closed_hat": [(i, 70 if i % 4 else 86) for i in range(0, step_count, 2)],
        }
    if groove == "sparse":
        return {
            "kick": [(0, 112), (9, 92)],
            "snare": [(8, 104)],
            "closed_hat": [(2, 64), (6, 68), (10, 64), (14, 72)],
        }
    if groove == "backbeat":
        return {
            "kick": [(0, 116), (8, 104)],
            "snare": [(4, 112), (12, 116)],
            "closed_hat": [(i, 76 if i % 4 else 92) for i in range(0, step_count, 2)],
        }
    raise OrchestronCliError(
        "unsupported_drum_groove",
        f"Unsupported drum groove '{groove}'.",
        retry=["Use one of: backbeat, four_on_floor, half_time, breakbeat, electro, sparse."],
    )


def configured_drummer_pad(rows: list[dict[str, Any]], definition: dict[str, Any], *, timing: dict[str, Any]) -> dict[str, Any]:
    length_beats = parse_int_range(definition.get("length_beats", 4), 1, 16, field="length_beats")
    step_count = resolved_pad_steps(length_beats, timing)
    row_steps = {row["id"]: [empty_drum_cell() for _ in range(MAX_STEPS_PER_PAD)] for row in rows}
    row_id_by_key = {row["key"]: row["id"] for row in rows}
    if "hits" in definition:
        hits = definition["hits"]
    else:
        hits = [{"key": GM_DRUMS[name], "at_step": step, "velocity": velocity}
                for name, groove_hits in drum_groove_hits(definition.get("groove") or "backbeat", step_count).items()
                for step, velocity in groove_hits if 0 <= step < MAX_STEPS_PER_PAD]
    for hit in hits:
        row_id = row_id_by_key[hit["key"]]
        row_steps[row_id][hit["at_step"]] = {**empty_drum_cell(), "active": True, "velocity": hit["velocity"]}
    return {
        "lengthBeats": length_beats,
        "stepCount": step_count,
        "rows": [{"rowId": row["id"], "steps": row_steps[row["id"]]} for row in rows],
    }


def add_drummer_track_to_config(
    config: dict[str, Any],
    *,
    channel: int,
    name: str | None,
    length_beats: int,
    groove: str | None,
    enabled: bool,
    active_pad: int = 0,
    pad_definitions: list[dict[str, Any]] | None = None,
    pad_loop_pattern: dict[str, Any] | None = None,
    pad_loop_enabled: bool | None = None,
    pad_loop_repeat: bool = False,
    include_primary_pad: bool = True,
    timing_override: dict[str, Any] | None = None,
    hits: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    active_pad = parse_internal_pad_index(active_pad, field="active_pad")
    sequencer = ensure_sequencer(config)
    timing = copy.deepcopy(timing_override or sequencer.get("timing") or default_timing())
    tracks = sequencer.setdefault("drummerTracks", [])
    rows = default_drum_rows()
    definitions = []
    if include_primary_pad:
        definitions.append(
            {
                "pad_index": active_pad,
                "length_beats": length_beats,
                "groove": groove,
                "hits": hits,
            }
        )
    definitions.extend(pad_definitions or [])
    merged = merge_pad_definitions(
        definitions,
        base={"pad_index": active_pad, "length_beats": length_beats},
        pattern_fields=("groove", "hits"),
    )
    row_keys = {row["key"] for row in rows}
    for pad_index, definition in merged.items():
        field = f"pads[{pad_index}]"
        if "hits" not in definition:
            continue
        if "groove" in definition:
            raise OrchestronCliError("conflicting_drum_pattern", "Choose hits or groove for each pad, not both.", path=field)
        pad_length = parse_int_range(definition["length_beats"], 1, 16, field=f"{field}.length_beats")
        definition["hits"] = validate_drum_hits(definition["hits"], step_count=resolved_pad_steps(pad_length, timing), field=f"{field}.hits")
        for hit in definition["hits"]:
            if hit["key"] not in row_keys:
                rows.append({"id": f"drum-row-{len(rows) + 1}", "key": hit["key"]})
                row_keys.add(hit["key"])
    pads = [default_drummer_pad(rows, length_beats=length_beats, timing=timing) for _ in range(DEFAULT_PAD_COUNT)]
    for pad_index, definition in merged.items():
        pads[pad_index] = configured_drummer_pad(rows, definition, timing=timing)
    active_pad_state = pads[active_pad]
    track = {
        "id": next_track_id(tracks, "drum"),
        "name": name or f"Drummer Sequencer {len(tracks) + 1}",
        "midiChannel": channel,
        "timing": timing,
        "lengthBeats": active_pad_state["lengthBeats"],
        "stepCount": active_pad_state["stepCount"],
        "activePad": active_pad,
        "queuedPad": None,
        "padLoopEnabled": False,
        "padLoopRepeat": True,
        "padLoopSequence": [],
        "padLoopPattern": empty_pad_loop_pattern(),
        "rows": rows,
        "pads": pads,
        "enabled": enabled,
        "queuedEnabled": None,
    }
    apply_pad_loop_settings(track, pattern=pad_loop_pattern, enabled=pad_loop_enabled, repeat=pad_loop_repeat)
    tracks.append(track)
    return track


def parse_curve(value: str) -> list[dict[str, Any]]:
    presets = {
        "flat": [(0.0, 64), (1.0, 64)],
        "ramp_up": [(0.0, 0), (1.0, 127)],
        "ramp_down": [(0.0, 127), (1.0, 0)],
        "triangle": [(0.0, 0), (0.5, 127), (1.0, 0)],
        "pulse": [(0.0, 0), (0.49, 0), (0.5, 127), (1.0, 127)],
        "slow_sweep": [(0.0, 24), (0.5, 96), (1.0, 48)],
        "adsr": [(0.0, 0), (0.15, 127), (0.45, 84), (0.85, 84), (1.0, 0)],
    }
    points = presets.get(value)
    if points is None:
        points = []
        for token in value.split(","):
            if ":" not in token:
                raise OrchestronCliError(
                    "invalid_curve",
                    f"Invalid curve token '{token}'.",
                    retry=["Use a preset like slow_sweep or comma-separated position:value pairs such as 0:24,0.5:96,1:48."],
                )
            pos_text, val_text = token.split(":", 1)
            try:
                pos = float(pos_text)
                val = int(val_text)
            except ValueError as exc:
                raise OrchestronCliError("invalid_curve", f"Invalid curve token '{token}'.") from exc
            points.append((pos, val))
    result = []
    for index, (position, cc_value) in enumerate(points):
        result.append(
            {
                "id": f"kp-{index + 1}",
                "position": max(0.0, min(1.0, float(position))),
                "value": max(0, min(127, int(cc_value))),
            }
        )
    return sorted(result, key=lambda item: item["position"])


def configured_controller_pad(definition: dict[str, Any], *, timing: dict[str, Any]) -> dict[str, Any]:
    length_beats = parse_int_range(definition.get("length_beats", 8), 1, 32, field="length_beats")
    step_count = resolved_pad_steps(length_beats, timing)
    return {
        "lengthBeats": length_beats,
        "stepCount": step_count,
        "keypoints": parse_curve(str(definition.get("curve", "slow_sweep"))),
        "steps": normalize_controller_steps(definition.get("steps")),
    }


def add_controller_sequencer_to_config(
    config: dict[str, Any],
    *,
    controller_number: int,
    name: str | None,
    length_beats: int,
    curve: str,
    enabled: bool,
    target_channels: list[int] | None = None,
    active_pad: int = 0,
    pad_definitions: list[dict[str, Any]] | None = None,
    pad_loop_pattern: dict[str, Any] | None = None,
    pad_loop_enabled: bool | None = None,
    pad_loop_repeat: bool = False,
    include_primary_pad: bool = True,
    timing_override: dict[str, Any] | None = None,
) -> dict[str, Any]:
    active_pad = parse_internal_pad_index(active_pad, field="active_pad")
    sequencer = ensure_sequencer(config)
    timing = copy.deepcopy(timing_override or sequencer.get("timing") or default_timing())
    tracks = sequencer.setdefault("controllerSequencers", [])
    pads = [default_controller_pad(length_beats=length_beats, timing=timing) for _ in range(DEFAULT_PAD_COUNT)]
    definitions = []
    if include_primary_pad:
        definitions.append(
            {
                "pad_index": active_pad,
                "length_beats": length_beats,
                "curve": curve,
            }
        )
    definitions.extend(pad_definitions or [])
    merged = merge_pad_definitions(
        definitions,
        base={"pad_index": active_pad, "length_beats": length_beats, "curve": curve},
        pattern_fields=("curve",),
    )
    for pad_index, definition in merged.items():
        pads[pad_index] = configured_controller_pad(definition, timing=timing)
    active_pad_state = pads[active_pad]
    track = {
        "id": next_track_id(tracks, "cc-seq"),
        "name": name or f"Controller Sequencer {len(tracks) + 1}",
        "controllerNumber": controller_number,
        "controllerMode": "curve",
        "resetValue": 0,
        "targetChannels": target_channels or list(range(1, 17)),
        "timing": timing,
        "lengthBeats": active_pad_state["lengthBeats"],
        "stepCount": active_pad_state["stepCount"],
        "activePad": active_pad,
        "queuedPad": None,
        "padLoopEnabled": False,
        "padLoopRepeat": True,
        "padLoopSequence": [],
        "padLoopPattern": empty_pad_loop_pattern(),
        "enabled": enabled,
        "pads": pads,
        "keypoints": active_pad_state["keypoints"],
    }
    apply_pad_loop_settings(track, pattern=pad_loop_pattern, enabled=pad_loop_enabled, repeat=pad_loop_repeat)
    tracks.append(track)
    return track


def add_midi_controller_to_config(
    config: dict[str, Any],
    *,
    controller_number: int,
    name: str | None,
    value: int,
    enabled: bool,
    target_channels: list[int] | None = None,
) -> dict[str, Any]:
    sequencer = ensure_sequencer(config)
    controllers = sequencer.setdefault("midiControllers", [])
    controller = {
        "id": next_track_id(controllers, "cc"),
        "name": name or f"Controller {len(controllers) + 1}",
        "controllerNumber": controller_number,
        "targetChannels": target_channels or list(range(1, 17)),
        "value": value,
        "enabled": enabled,
    }
    controllers.append(controller)
    return controller


def add_arpeggiator_to_config(
    config: dict[str, Any],
    *,
    input_channel: int,
    target_channel: int,
    name: str | None,
    pattern: str,
    rate: str,
    octaves: int,
    enabled: bool,
) -> dict[str, Any]:
    if pattern not in ARPEGGIATOR_PATTERNS:
        raise OrchestronCliError("invalid_arpeggiator_pattern", f"Unsupported arpeggiator pattern '{pattern}'.")
    if rate not in ARPEGGIATOR_RATES:
        raise OrchestronCliError("invalid_arpeggiator_rate", f"Unsupported arpeggiator rate '{rate}'.")
    sequencer = ensure_sequencer(config)
    arps = sequencer.setdefault("arpeggiators", [])
    arp = {
        "id": next_track_id(arps, "arp"),
        "name": name or f"Arpeggiator {len(arps) + 1}",
        "enabled": enabled,
        "inputChannel": input_channel,
        "targetChannel": target_channel,
        "presetId": None,
        "rate": rate,
        "gateRatio": 0.72,
        "swing": 0.0,
        "octaves": octaves,
        "pattern": pattern,
        "latch": False,
        "velocityMode": "input",
        "fixedVelocity": 100,
        "accentCycle": [],
        "probability": 1.0,
        "repeats": 1,
        "humanizeMs": 0.0,
        "humanizeVelocity": 0,
        "transpose": 0,
        "scaleQuantize": False,
        "scaleRoot": "C",
        "scaleType": "minor",
        "mode": "aeolian",
        "restartMode": "first_note",
    }
    normalize_arpeggiator(arp)
    arps.append(arp)
    return arp


def key_pitch_class(root: str) -> tuple[int, bool]:
    if root not in SCALE_ROOTS:
        raise OrchestronCliError("invalid_key", f"Unsupported key/root '{root}'.")
    return SCALE_ROOTS[root]


def roman_to_note_chord(roman: str, *, key: str, mode: str, octave: int) -> tuple[int, str]:
    match = ROMAN_RE.match(roman.strip())
    if not match:
        raise OrchestronCliError(
            "invalid_roman",
            f"Invalid Roman numeral '{roman}'.",
            retry=["Use values like i7, IV7, bVIImaj7, v, or Imaj7."],
        )
    accidentals, numeral, suffix = match.groups()
    mode_intervals = MODE_INTERVALS.get(mode)
    if mode_intervals is None:
        raise OrchestronCliError("invalid_mode", f"Unsupported mode '{mode}'.")
    degree_map = {"I": 0, "II": 1, "III": 2, "IV": 3, "V": 4, "VI": 5, "VII": 6}
    degree = degree_map.get(numeral.upper())
    if degree is None:
        raise OrchestronCliError("invalid_roman_degree", f"Unsupported Roman degree '{numeral}'.")
    root_pc, prefer_flats = key_pitch_class(key)
    accidental_offset = accidentals.count("#") - accidentals.count("b")
    note_pc = (root_pc + mode_intervals[degree] + accidental_offset) % 12
    root_note = note_name_to_midi(midi_to_note_name(note_pc + (octave + 1) * 12, prefer_flats=prefer_flats))
    chord = roman_chord_quality(note_pc, key_root_pc=root_pc, mode=mode, suffix=suffix, lowercase=numeral.islower())
    return root_note, chord


def roman_chord_quality(note_pc: int, *, key_root_pc: int, mode: str, suffix: str, lowercase: bool) -> str:
    normalized_suffix = suffix.strip()
    if normalized_suffix:
        if normalized_suffix == "7":
            return diatonic_seventh_quality(note_pc, key_root_pc=key_root_pc, mode=mode)
        return normalize_chord_label(normalized_suffix)
    return "min" if lowercase else "maj"


def diatonic_seventh_quality(note_pc: int, *, key_root_pc: int, mode: str) -> str:
    scale = [(key_root_pc + interval) % 12 for interval in MODE_INTERVALS[mode]]
    if note_pc not in scale:
        return "dom7"
    degree = scale.index(note_pc)
    pcs = []
    for tone in (0, 2, 4, 6):
        pcs.append(scale[(degree + tone) % len(scale)])
    intervals = sorted(((pc - note_pc) % 12 for pc in pcs))
    if intervals == [0, 4, 7, 11]:
        return "maj7"
    if intervals == [0, 3, 7, 10]:
        return "min7"
    if intervals == [0, 4, 7, 10]:
        return "dom7"
    if intervals == [0, 3, 6, 10]:
        return "m7b5"
    if intervals == [0, 3, 6, 9]:
        return "dim7"
    return "dom7"


def load_score_spec(path: Path) -> dict[str, Any]:
    if not path.exists():
        raise OrchestronCliError("score_spec_missing", f"Score spec file not found: {path}")
    text = path.read_text(encoding="utf-8")
    if path.suffix.lower() == ".json":
        parsed = json.loads(text)
    else:
        try:
            import yaml  # type: ignore
        except ImportError as exc:
            raise OrchestronCliError(
                "yaml_dependency_missing",
                "YAML score specs require PyYAML.",
                retry=["Use a .json score spec or install PyYAML in the backend environment."],
            ) from exc
        parsed = yaml.safe_load(text)
    if not isinstance(parsed, dict):
        raise OrchestronCliError("invalid_score_spec", "Score spec must be a JSON/YAML object.")
    return parsed


def first_mapping_value(mapping: dict[str, Any], *keys: str, default: Any = None) -> Any:
    for key in keys:
        if key in mapping:
            return mapping[key]
    return default


def has_pad_loop_pattern_content(raw: Any) -> bool:
    if raw is None:
        return False
    if isinstance(raw, str):
        return bool(raw.strip())
    if isinstance(raw, list):
        return bool(raw)
    if isinstance(raw, dict):
        if "pattern" in raw:
            return has_pad_loop_pattern_content(raw["pattern"])
        return any(key in raw for key in ("rootSequence", "root_sequence", "root", "sequence", "items", "groups", "superGroups", "super_groups", "supers"))
    return False


def score_pad_loop_settings(track_spec: dict[str, Any], *, field: str) -> tuple[dict[str, Any] | None, bool | None, bool]:
    enabled = parse_optional_bool(first_mapping_value(track_spec, "pad_loop_enabled", "padLoopEnabled"), field=f"{field}.pad_loop_enabled")
    repeat_raw = first_mapping_value(track_spec, "pad_loop_repeat", "padLoopRepeat", default=False)
    repeat = parse_optional_bool(repeat_raw, field=f"{field}.pad_loop_repeat")
    repeat = True if repeat is None else repeat
    raw_loop = first_mapping_value(track_spec, "pad_loop", "padLoop", "pad_loop_pattern", "padLoopPattern")
    if isinstance(raw_loop, dict):
        enabled = parse_optional_bool(
            first_mapping_value(raw_loop, "enabled", "pad_loop_enabled", "padLoopEnabled", default=enabled),
            field=f"{field}.pad_loop.enabled",
        )
        nested_repeat = parse_optional_bool(
            first_mapping_value(raw_loop, "repeat", "pad_loop_repeat", "padLoopRepeat", default=repeat),
            field=f"{field}.pad_loop.repeat",
        )
        repeat = repeat if nested_repeat is None else nested_repeat
        raw_pattern = raw_loop.get("pattern", raw_loop)
        pattern = parse_pad_loop_pattern(raw_pattern, field=f"{field}.pad_loop") if has_pad_loop_pattern_content(raw_pattern) else None
    elif raw_loop is not None:
        pattern = parse_pad_loop_pattern(raw_loop, field=f"{field}.pad_loop")
    elif "pad_loop_sequence" in track_spec or "padLoopSequence" in track_spec:
        raw_sequence = first_mapping_value(track_spec, "pad_loop_sequence", "padLoopSequence")
        pattern = parse_pad_loop_pattern(raw_sequence, field=f"{field}.pad_loop_sequence")
    else:
        pattern = None
    return pattern, enabled, repeat


def score_pads(track_spec: dict[str, Any], *, field: str) -> list[dict[str, Any]]:
    raw_pads = track_spec.get("pads")
    if raw_pads is None:
        return []
    if not isinstance(raw_pads, list):
        raise OrchestronCliError("invalid_score_spec", f"{field}.pads must be a list.", path=f"{field}.pads")
    pads = []
    for index, entry in enumerate(raw_pads):
        if not isinstance(entry, dict):
            raise OrchestronCliError("invalid_score_spec", "Pad entries must be objects.", path=f"{field}.pads[{index}]")
        pads.append(entry)
    return pads


def has_melodic_material(spec: dict[str, Any]) -> bool:
    return any(key in spec for key in ("steps", "events", "progression", "grid_pattern", "gridPattern"))


def melodic_pad_definition_from_score(
    spec: dict[str, Any],
    *,
    field: str,
    fallback_pad_index: int,
    key: str,
    mode: str,
    default_length_beats: int,
    default_scale_type: str,
    default_velocity: int,
    require_pattern: bool,
) -> dict[str, Any] | None:
    if not has_melodic_material(spec):
        if require_pattern:
            raise OrchestronCliError(
                "unsupported_score_track",
                "Melodic score tracks need events, progression, steps, grid_pattern, or pads.",
                path=field,
                retry=["Add explicit events, a progression, a steps string, a grid_pattern, or pad definitions."],
            )
        return None
    pad_index = parse_score_pad_index(spec, fallback=fallback_pad_index, field=field)
    length_beats = clamp_int(spec.get("length_beats", default_length_beats), 1, 16, field=f"{field}.length_beats")
    local_key = str(first_mapping_value(spec, "key", "scale_root", default=key))
    local_mode = str(spec.get("mode", mode))
    scale_root = str(spec.get("scale_root", local_key))
    scale_type = str(spec.get("scale_type", default_scale_type))
    velocity = clamp_int(spec.get("velocity", default_velocity), 1, 127, field=f"{field}.velocity")
    steps_value = spec.get("steps")
    steps_pattern: str | None = None
    grid_pattern: str | None = None
    if isinstance(steps_value, str):
        steps_pattern = steps_value
    elif isinstance(steps_value, list):
        steps_pattern = " ".join(str(item) for item in steps_value)
    else:
        events = spec.get("events")
        progression = spec.get("progression")
        step_tokens = []
        if isinstance(events, list):
            for event_index, entry in enumerate(events):
                if not isinstance(entry, dict):
                    raise OrchestronCliError("invalid_score_spec", "event entries must be objects.", path=f"{field}.events[{event_index}]")
                note = entry.get("root")
                if not isinstance(note, str):
                    raise OrchestronCliError("invalid_score_spec", "event.root is required.", path=f"{field}.events[{event_index}].root")
                chord = normalize_chord_label(str(entry.get("chord", "none")))
                at = clamp_int(entry.get("at_step", 0), 0, MAX_STEPS_PER_PAD - 1, field=f"{field}.events[{event_index}].at_step")
                duration = clamp_int(entry.get("duration_steps", 1), 1, MAX_STEPS_PER_PAD, field=f"{field}.events[{event_index}].duration_steps")
                step_tokens.append(f"s{at}={note}:{chord}/{duration}s")
        elif isinstance(progression, list):
            cursor = 0
            for prog_index, entry in enumerate(progression):
                if isinstance(entry, str):
                    roman = entry
                    duration = length_beats
                    at = cursor
                elif isinstance(entry, dict):
                    roman = str(entry.get("roman", ""))
                    duration = clamp_int(entry.get("duration_steps", length_beats), 1, MAX_STEPS_PER_PAD, field=f"{field}.progression[{prog_index}].duration_steps")
                    at = clamp_int(entry.get("at_step", cursor), 0, MAX_STEPS_PER_PAD - 1, field=f"{field}.progression[{prog_index}].at_step")
                else:
                    raise OrchestronCliError("invalid_score_spec", "progression entries must be strings or objects.", path=f"{field}.progression[{prog_index}]")
                note, chord = roman_to_note_chord(roman, key=local_key, mode=local_mode, octave=int(spec.get("octave", 3)))
                root = midi_to_note_name(note, prefer_flats=key_pitch_class(local_key)[1])
                step_tokens.append(f"s{at}={root}:{chord}/{duration}s")
                cursor = at + duration
        if step_tokens or isinstance(events, list):
            steps_pattern = " ".join(step_tokens)
        else:
            raw_grid = first_mapping_value(spec, "grid_pattern", "gridPattern")
            if isinstance(raw_grid, str):
                grid_pattern = raw_grid
    if steps_pattern is None and grid_pattern is None and require_pattern:
        raise OrchestronCliError(
            "unsupported_score_track",
            "Melodic score tracks need events, progression, steps, grid_pattern, or pads.",
            path=field,
            retry=["Add explicit events, a progression, a steps string, a grid_pattern, or pad definitions."],
        )
    return {
        "pad_index": pad_index,
        "length_beats": length_beats,
        "scale_root": scale_root,
        "scale_type": scale_type,
        "mode": local_mode,
        "steps_pattern": steps_pattern,
        "grid_pattern": grid_pattern,
        "velocity": velocity,
    }


def melodic_pad_definitions_from_score(
    track_spec: dict[str, Any],
    *,
    field: str,
    key: str,
    mode: str,
) -> tuple[int, list[dict[str, Any]]]:
    active_pad = parse_score_pad_index(track_spec, fallback=0, field=field)
    length_beats = clamp_int(track_spec.get("length_beats", 4), 1, 16, field=f"{field}.length_beats")
    scale_type = str(track_spec.get("scale_type", "minor"))
    velocity = clamp_int(track_spec.get("velocity", 100), 1, 127, field=f"{field}.velocity")
    pads = score_pads(track_spec, field=field)
    definitions = []
    primary = melodic_pad_definition_from_score(
        track_spec,
        field=field,
        fallback_pad_index=active_pad,
        key=key,
        mode=mode,
        default_length_beats=length_beats,
        default_scale_type=scale_type,
        default_velocity=velocity,
        require_pattern=not pads,
    )
    if primary is not None:
        definitions.append(primary)
    for pad_list_index, pad_spec in enumerate(pads):
        definitions.append(
            melodic_pad_definition_from_score(
                pad_spec,
                field=f"{field}.pads[{pad_list_index}]",
                fallback_pad_index=pad_list_index,
                key=str(track_spec.get("key", key)),
                mode=str(track_spec.get("mode", mode)),
                default_length_beats=length_beats,
                default_scale_type=scale_type,
                default_velocity=velocity,
                require_pattern=True,
            )
        )
    return active_pad, definitions


def drummer_pad_definitions_from_score(track_spec: dict[str, Any], *, field: str) -> tuple[int, bool, list[dict[str, Any]]]:
    active_pad = parse_score_pad_index(track_spec, fallback=0, field=field)
    length_beats = clamp_int(track_spec.get("length_beats", 4), 1, 16, field=f"{field}.length_beats")
    pads = score_pads(track_spec, field=field)
    definitions = []
    include_primary = not pads or "groove" in track_spec or "hits" in track_spec
    for definition, _, source in score_pad_sources(track_spec, field=field):
        if "hits" in definition:
            if definition["hits"] is None:
                raise OrchestronCliError("invalid_drum_hits", "Use hits: [] for an empty pattern.", path=f"{source}.hits")
            if "groove" in definition:
                raise OrchestronCliError("conflicting_drum_pattern", "Choose hits or groove for each pad, not both.", path=source)
    for pad_list_index, pad_spec in enumerate(pads):
        definitions.append(
            {
                "pad_index": parse_score_pad_index(pad_spec, fallback=pad_list_index, field=f"{field}.pads[{pad_list_index}]"),
                "length_beats": clamp_int(pad_spec.get("length_beats", length_beats), 1, 16, field=f"{field}.pads[{pad_list_index}].length_beats"),
                **({"hits": pad_spec["hits"]} if "hits" in pad_spec else {"groove": str(pad_spec.get("groove", "backbeat"))}),
            }
        )
    return active_pad, include_primary, definitions


def controller_pad_definitions_from_score(track_spec: dict[str, Any], *, field: str) -> tuple[int, bool, list[dict[str, Any]]]:
    active_pad = parse_score_pad_index(track_spec, fallback=0, field=field)
    length_beats = clamp_int(track_spec.get("length_beats", 8), 1, 32, field=f"{field}.length_beats")
    pads = score_pads(track_spec, field=field)
    definitions = []
    include_primary = not pads or "curve" in track_spec
    for pad_list_index, pad_spec in enumerate(pads):
        definitions.append(
            {
                "pad_index": parse_score_pad_index(pad_spec, fallback=pad_list_index, field=f"{field}.pads[{pad_list_index}]"),
                "length_beats": clamp_int(pad_spec.get("length_beats", length_beats), 1, 32, field=f"{field}.pads[{pad_list_index}].length_beats"),
                "curve": str(pad_spec.get("curve", "slow_sweep")),
            }
        )
    return active_pad, include_primary, definitions


def score_integer(value: Any, low: int, high: int, *, field: str) -> int:
    if type(value) is not int or not low <= value <= high:
        raise OrchestronCliError("invalid_score_spec", f"{field} must be an integer in {low}..{high}.", path=field)
    return value


def score_track_timing(spec: dict[str, Any], inherited: dict[str, Any], *, field: str) -> dict[str, Any] | None:
    if "timing" not in spec:
        return None
    path = f"{field}.timing"
    raw = spec["timing"]
    fields = {
        "meter_numerator": ("meterNumerator", {2, 3, 4, 5, 6, 7}),
        "meter_denominator": ("meterDenominator", {4, 8}),
        "steps_per_beat": ("stepsPerBeat", {1, 2, 3, 4, 6, 8}),
        "beat_rate_numerator": ("beatRateNumerator", {1, 2, 3, 4, 5, 7}),
        "beat_rate_denominator": ("beatRateDenominator", {1, 2, 3, 4, 5}),
    }
    if not isinstance(raw, dict) or set(raw) - fields.keys():
        raise OrchestronCliError("invalid_score_timing", "Use local meter, subdivision and beat-rate fields; tempo is global.", path=path)
    timing = copy.deepcopy(inherited)
    for key, (target, choices) in fields.items():
        if key in raw:
            if type(raw[key]) is not int or raw[key] not in choices:
                raise OrchestronCliError("invalid_score_timing", f"{key} must be one of {sorted(choices)}.", path=f"{path}.{key}")
            timing[target] = raw[key]
    if (timing["beatRateNumerator"], timing["beatRateDenominator"]) not in {
        (1, 1), (2, 1), (3, 2), (4, 3), (3, 4), (5, 4), (4, 5), (7, 4),
    }:
        raise OrchestronCliError("invalid_score_timing", "Unsupported local beat-rate ratio.", path=path)
    return timing


def apply_score_event_dynamics(track: dict[str, Any], spec: dict[str, Any], *, field: str, strict: bool) -> None:
    for definition, pad_index, source in score_pad_sources(spec, field=field):
        if "timing" in definition and definition is not spec:
            raise OrchestronCliError("invalid_score_timing", "Timing belongs to a track, not an individual pad.", path=f"{source}.timing")
        selected = None if isinstance(definition.get("steps"), (str, list)) else "events" if isinstance(definition.get("events"), list) else "progression"
        pad = track["pads"][pad_index]
        occupied: set[int] = set()
        for collection in ("events", "progression"):
            cursor = 0
            material = definition.get(collection)
            for index, entry in enumerate(material if isinstance(material, list) else []):
                path = f"{source}.{collection}[{index}]"
                obj = entry if isinstance(entry, dict) else {}
                at = obj.get("at_step", cursor if collection == "progression" else 0)
                duration = obj.get("duration_steps", definition.get("length_beats", spec.get("length_beats", 4)) if collection == "progression" else 1)
                if "velocity" in obj and selected != collection:
                    raise OrchestronCliError("unused_event_velocity", "Velocity is attached to unused musical material.", path=path)
                if selected == collection:
                    if strict:
                        allowed = {"at_step", "duration_steps", "velocity", "timing_offset_percent", "strum_direction", "strum_spread_percent"}
                        allowed |= {"root", "chord"} if collection == "events" else {"roman"}
                        if set(obj) - allowed:
                            raise OrchestronCliError("invalid_score_spec", "Unknown event fields; use separate tracks for independent voices.", path=path)
                        at = score_integer(at, 0, pad["stepCount"] - 1, field=f"{path}.at_step")
                        duration = score_integer(duration, 1, pad["stepCount"] - at, field=f"{path}.duration_steps")
                        cells = set(range(at, at + duration))
                        if cells & occupied:
                            raise OrchestronCliError("overlapping_score_events", "Events overlap in one voice; use separate melodic tracks.", path=path)
                        occupied.update(cells)
                    if "velocity" in obj:
                        velocity = score_integer(obj["velocity"], 1, 127, field=f"{path}.velocity")
                        at = score_integer(at, 0, pad["stepCount"] - 1, field=f"{path}.at_step")
                        pad["steps"][at]["velocity"] = velocity
                if collection == "progression":
                    cursor = at + duration


def apply_score_spec_to_config(config: dict[str, Any], spec: dict[str, Any]) -> list[dict[str, Any]]:
    if type(spec.get("version", 1)) is not int or spec.get("version", 1) not in (1, 2):
        raise OrchestronCliError("unsupported_score_version", "Supported score versions are 1 and 2.", path="version")
    staged = copy.deepcopy(config)
    created = _apply_score_spec_to_config(staged, spec)
    config.clear()
    config.update(staged)
    return created


def _apply_score_spec_to_config(config: dict[str, Any], spec: dict[str, Any]) -> list[dict[str, Any]]:
    created: list[dict[str, Any]] = []
    sequencer = ensure_sequencer(config)
    tempo = spec.get("tempo")
    if tempo is not None:
        bpm = clamp_int(tempo, 30, 300, field="tempo")
        sequencer["timing"]["tempoBPM"] = bpm
        sequencer["tempoBPM"] = bpm
    key = str(spec.get("key", "C"))
    mode = str(spec.get("mode", "aeolian"))
    default_channel = 1
    tracks = spec.get("tracks", [])
    if not isinstance(tracks, list):
        raise OrchestronCliError("invalid_score_spec", "score.tracks must be a list.", path="tracks")
    for index, track_spec in enumerate(tracks):
        if not isinstance(track_spec, dict):
            raise OrchestronCliError("invalid_score_spec", "track entries must be objects.", path=f"tracks[{index}]")
        track_type = str(track_spec.get("type", "melodic"))
        for definition, _, source in score_pad_sources(track_spec, field=f"tracks[{index}]"):
            for name in ("strum_direction", "strum_spread_percent"):
                if name in definition:
                    raise OrchestronCliError("invalid_step_strum", "Use step_strum for track/pad strumming assignments.",
                                             path=f"{source}.{name}")
            if track_type != "melodic":
                if "step_strum" in definition:
                    raise OrchestronCliError("unsupported_strum_track", "step_strum requires a melodic track.",
                                             path=f"{source}.step_strum")
                for collection in ("events", "progression"):
                    material = definition.get(collection)
                    for entry_index, entry in enumerate(material if isinstance(material, list) else []):
                        if isinstance(entry, dict) and {"strum_direction", "strum_spread_percent"} & entry.keys():
                            raise OrchestronCliError("unsupported_strum_track", "Strumming requires a melodic track.",
                                                     path=f"{source}.{collection}[{entry_index}]")
        if track_type != "drummer":
            for definition, _, source in score_pad_sources(track_spec, field=f"tracks[{index}]"):
                if "hits" in definition:
                    raise OrchestronCliError("unsupported_drum_hits", "hits requires a drummer track.", path=f"{source}.hits")
                if "step_ratchets" in definition:
                    raise OrchestronCliError("unsupported_ratchet_track", "step_ratchets requires a drummer track.",
                                             path=f"{source}.step_ratchets")
        if track_type == "melodic":
            field = f"tracks[{index}]"
            channel = clamp_int(track_spec.get("channel", default_channel), 1, 16, field=f"{field}.channel")
            length_beats = clamp_int(track_spec.get("length_beats", 4), 1, 16, field=f"{field}.length_beats")
            track_key = str(track_spec.get("key", key))
            track_mode = str(track_spec.get("mode", mode))
            active_pad, pad_definitions = melodic_pad_definitions_from_score(track_spec, field=field, key=track_key, mode=track_mode)
            pad_loop_pattern, pad_loop_enabled, pad_loop_repeat = score_pad_loop_settings(track_spec, field=field)
            created.append(
                add_melodic_track_to_config(
                    config,
                    channel=channel,
                    name=track_spec.get("name") if isinstance(track_spec.get("name"), str) else None,
                    length_beats=length_beats,
                    scale_root=str(track_spec.get("scale_root", track_key)),
                    scale_type=str(track_spec.get("scale_type", "minor")),
                    mode=track_mode,
                    enabled=bool(track_spec.get("enabled", True)),
                    steps_pattern=None,
                    grid_pattern=None,
                    velocity=clamp_int(track_spec.get("velocity", 100), 1, 127, field=f"{field}.velocity"),
                    active_pad=active_pad,
                    pad_definitions=pad_definitions,
                    pad_loop_pattern=pad_loop_pattern,
                    pad_loop_enabled=pad_loop_enabled,
                    pad_loop_repeat=pad_loop_repeat,
                    timing_override=score_track_timing(track_spec, sequencer["timing"], field=field),
                )
            )
        elif track_type == "drummer":
            field = f"tracks[{index}]"
            active_pad, include_primary_pad, pad_definitions = drummer_pad_definitions_from_score(track_spec, field=field)
            pad_loop_pattern, pad_loop_enabled, pad_loop_repeat = score_pad_loop_settings(track_spec, field=field)
            created.append(
                add_drummer_track_to_config(
                    config,
                    channel=clamp_int(track_spec.get("channel", 10), 1, 16, field=f"{field}.channel"),
                    name=track_spec.get("name") if isinstance(track_spec.get("name"), str) else None,
                    length_beats=clamp_int(track_spec.get("length_beats", 4), 1, 16, field=f"{field}.length_beats"),
                    groove=track_spec.get("groove"),
                    hits=track_spec.get("hits"),
                    enabled=bool(track_spec.get("enabled", True)),
                    active_pad=active_pad,
                    pad_definitions=pad_definitions,
                    pad_loop_pattern=pad_loop_pattern,
                    pad_loop_enabled=pad_loop_enabled,
                    pad_loop_repeat=pad_loop_repeat,
                    timing_override=score_track_timing(track_spec, sequencer["timing"], field=field),
                    include_primary_pad=include_primary_pad,
                )
            )
        elif track_type == "controller":
            field = f"tracks[{index}]"
            active_pad, include_primary_pad, pad_definitions = controller_pad_definitions_from_score(track_spec, field=field)
            pad_loop_pattern, pad_loop_enabled, pad_loop_repeat = score_pad_loop_settings(track_spec, field=field)
            created.append(
                add_controller_sequencer_to_config(
                    config,
                    target_channels=[midi_integer(str(track_spec["channel"]), f"{field}.channel", 1, 16)]
                                    if "channel" in track_spec else None,
                    controller_number=clamp_int(track_spec.get("cc", track_spec.get("controller_number", 74)), 0, 127, field=f"{field}.cc"),
                    name=track_spec.get("name") if isinstance(track_spec.get("name"), str) else None,
                    length_beats=clamp_int(track_spec.get("length_beats", 8), 1, 32, field=f"{field}.length_beats"),
                    curve=str(track_spec.get("curve", "slow_sweep")),
                    enabled=bool(track_spec.get("enabled", True)),
                    active_pad=active_pad,
                    pad_definitions=pad_definitions,
                    pad_loop_pattern=pad_loop_pattern,
                    pad_loop_enabled=pad_loop_enabled,
                    pad_loop_repeat=pad_loop_repeat,
                    timing_override=score_track_timing(track_spec, sequencer["timing"], field=field),
                    include_primary_pad=include_primary_pad,
                )
            )
        elif track_type == "arpeggiator":
            if "timing" in track_spec:
                raise OrchestronCliError("invalid_score_timing", "Arpeggiators use rate, not track timing.", path=f"tracks[{index}].timing")
            created.append(
                add_arpeggiator_to_config(
                    config,
                    input_channel=clamp_int(track_spec.get("input_channel", 3), 1, 16, field=f"tracks[{index}].input_channel"),
                    target_channel=clamp_int(track_spec.get("target_channel", 1), 1, 16, field=f"tracks[{index}].target_channel"),
                    name=track_spec.get("name") if isinstance(track_spec.get("name"), str) else None,
                    pattern=str(track_spec.get("pattern", "up")),
                    rate=str(track_spec.get("rate", "1/16")),
                    octaves=clamp_int(track_spec.get("octaves", 1), 1, 4, field=f"tracks[{index}].octaves"),
                    enabled=bool(track_spec.get("enabled", True)),
                )
            )
        else:
            raise OrchestronCliError("unsupported_score_track", f"Unsupported track type '{track_type}'.", path=f"tracks[{index}].type")
        if track_type in ("melodic", "drummer"):
            apply_score_step_timing(created[-1], track_type, track_spec, field=f"tracks[{index}]")
        if track_type == "drummer":
            apply_score_step_ratchets(created[-1], track_spec, field=f"tracks[{index}]")
        if track_type == "melodic":
            apply_score_event_dynamics(created[-1], track_spec, field=f"tracks[{index}]", strict=spec.get("version", 1) == 2)
            apply_score_step_strum(created[-1], track_spec, field=f"tracks[{index}]")
    return created


def timing_integer(value: Any, low: int, high: int, *, field: str, cli: bool = False) -> int:
    if cli and isinstance(value, str) and re.fullmatch(r"[+-]?\d+", value):
        value = int(value)
    if type(value) is not int or not low <= value <= high:
        raise OrchestronCliError(
            "invalid_step_timing", f"{field} must be an integer from {low} through {high}.", path=field,
            retry=["Use whole percentages in -50..50, zero-based steps, and an existing pad/row."],
        )
    return value


def note_sequencers(config: dict[str, Any]) -> list[tuple[str, dict[str, Any]]]:
    sequencer = config.get("sequencer", {})
    return [(kind, track) for kind, collection in (("melodic", "tracks"), ("drummer", "drummerTracks"))
            for track in sequencer.get(collection, []) if isinstance(track, dict)]


def timing_track(config: dict[str, Any], track_id: str) -> tuple[str, dict[str, Any]]:
    matches = [(kind, track) for kind, track in note_sequencers(config) if track.get("id") == track_id]
    if len(matches) != 1:
        raise OrchestronCliError(
            "unknown_or_ambiguous_sequencer", f"Expected one melodic/drummer sequencer with ID '{track_id}'.",
            path="track", retry=["Run `edit sequencers list` and use a unique track ID."],
        )
    return matches[0]


def timing_cell(raw: Any, kind: str) -> dict[str, Any]:
    if isinstance(raw, dict):
        return dict(raw)
    if kind == "melodic":
        return {**default_step(), "note": raw if type(raw) is int else None}
    return {**empty_drum_cell(), "active": raw is True or type(raw) is int,
            "velocity": raw if type(raw) is int else 127}


def step_timing_targets(
    track: dict[str, Any], kind: str, pad_index: int, steps: list[int] | None,
    *, row_id: str | None = None, key: int | None = None, editing: bool = False, field: str = "step_timing",
) -> list[tuple[dict[str, Any], list[Any], int]]:
    pads = track.get("pads", [])
    if pad_index >= len(pads) or not isinstance(pads[pad_index], dict):
        raise OrchestronCliError("missing_pattern_pad", f"Pad {pad_index + 1} is missing.", path=field)
    pad = pads[pad_index]
    count = int(pad.get("stepCount", resolved_pad_steps(pad.get("lengthBeats", 4), track.get("timing") or default_timing())))
    indices = list(range(count)) if steps is None else list(dict.fromkeys(steps))
    for index in indices:
        timing_integer(index, 0, count - 1, field=f"{field}.at_step")
    if kind == "melodic":
        if row_id is not None or key is not None:
            raise OrchestronCliError("unexpected_drum_selector", "Melodic timing does not take a drum row/key.", path=field)
        rows = [({}, pad.get("steps", []))]
    else:
        if editing and row_id is None and key is None:
            raise OrchestronCliError("missing_drum_selector", "Drummer edits require --row or --key.", path=field,
                                     retry=["Run `edit sequencers list` to discover drum rows and keys."])
        matches = [row for row in track.get("rows", []) if
                   (row_id is None or row.get("id") == row_id) and (key is None or row.get("key") == key)]
        if not matches or ((row_id is not None or key is not None) and len(matches) != 1):
            raise OrchestronCliError("unknown_or_ambiguous_drum_row", "The drum selector must identify exactly one row.",
                                     path=field, retry=["Use --row with a row ID from `edit sequencers list`."])
        rows = []
        for row in matches:
            pad_rows = [entry for entry in pad.get("rows", []) if entry.get("rowId") == row.get("id")]
            if len(pad_rows) != 1:
                raise OrchestronCliError("missing_drum_pad_row", "The pad must contain exactly one matching drum row.", path=field)
            rows.append(({"rowId": row["id"], "key": row["key"]}, pad_rows[0].get("steps", [])))
    targets = []
    for metadata, cells in rows:
        if any(index >= len(cells) for index in indices):
            raise OrchestronCliError("missing_pattern_step", "The selected pad has missing step data.", path=field)
        targets.extend(({"pad": pad_index + 1, "step": index, **metadata}, cells, index) for index in indices)
    return targets


def set_step_timing_targets(track: dict[str, Any], kind: str, targets: list, percent: int) -> None:
    for metadata, cells, index in targets:
        cells[index] = {**timing_cell(cells[index], kind), "timingOffsetPercent": percent}
        # Older frontend snapshots also mirror the displayed melodic pad on the track.
        if kind == "melodic" and metadata["pad"] - 1 == track.get("activePad", 0) and "steps" in track:
            track["steps"] = copy.deepcopy(cells)


def local_step_milliseconds(config: dict[str, Any], track: dict[str, Any]) -> float:
    sequencer = config.get("sequencer", {})
    global_timing = timing_to_runtime(sequencer.get("timing") or default_timing())
    local = timing_to_runtime(track.get("timing") or sequencer.get("timing") or default_timing())
    # Tempo is global, whereas subdivision and beat ratio belong to the device.
    return 60000 / global_timing["tempo_bpm"] * 4 / local["meter_denominator"] / local["steps_per_beat"] * local["beat_rate_denominator"] / local["beat_rate_numerator"]


def step_timing_result(config: dict[str, Any], track: dict[str, Any], kind: str, targets: list) -> dict[str, Any]:
    step_ms = local_step_milliseconds(config, track)
    result = []
    for metadata, cells, index in targets:
        cell = timing_cell(cells[index], kind)
        percent = timing_integer(cell.get("timingOffsetPercent", 0), -50, 50, field="timingOffsetPercent")
        identity = {key: cell.get(key) for key in ("note", "chord", "hold", "velocity")} if kind == "melodic" else {
            "active": cell.get("active", False), "velocity": cell.get("velocity", 100)}
        result.append({**metadata, **identity, "timingOffsetPercent": percent,
                       "timingOffsetMilliseconds": round(percent / 100 * step_ms, 6)})
    return {"trackId": track["id"], "name": track.get("name"), "type": kind, "steps": result}


def score_pad_sources(spec: dict[str, Any], *, field: str) -> list[tuple[dict[str, Any], int, str]]:
    primary = parse_score_pad_index(spec, fallback=0, field=field)
    return [(spec, primary, field)] + [
        (pad, parse_score_pad_index(pad, fallback=index, field=f"{field}.pads[{index}]"), f"{field}.pads[{index}]")
        for index, pad in enumerate(score_pads(spec, field=field))
    ]


def apply_score_step_timing(track: dict[str, Any], kind: str, spec: dict[str, Any], *, field: str) -> None:
    """Resolve all timing after material generation, then apply without changing that material."""
    changes = []
    seen = set()
    for definition, pad_index, source in score_pad_sources(spec, field=field):
        assignments = []
        entries = definition.get("step_timing", [])
        if not isinstance(entries, list):
            raise OrchestronCliError("invalid_step_timing", "step_timing must be a list.", path=f"{source}.step_timing")
        assignments.extend((entry, f"{source}.step_timing[{index}]") for index, entry in enumerate(entries))
        if kind == "melodic":
            # Match the existing material precedence; do not silently accept timing on unused events.
            selected = None if isinstance(definition.get("steps"), (str, list)) else "events" if isinstance(definition.get("events"), list) else "progression"
            for collection in ("events", "progression"):
                cursor = 0
                material = definition.get(collection)
                for index, entry in enumerate(material if isinstance(material, list) else []):
                    default_duration = definition.get("length_beats", spec.get("length_beats", 4))
                    at = entry.get("at_step", cursor if collection == "progression" else 0) if isinstance(entry, dict) else cursor
                    duration = entry.get("duration_steps", default_duration) if isinstance(entry, dict) else default_duration
                    if isinstance(entry, dict) and "timing_offset_percent" in entry:
                        path = f"{source}.{collection}[{index}]"
                        if selected != collection:
                            raise OrchestronCliError("unused_event_timing", "Timing is attached to unused musical material.", path=path)
                        assignments.append(({"at_step": at, "timing_offset_percent": entry["timing_offset_percent"]}, path))
                    if collection == "progression":
                        cursor = clamp_int(at, 0, MAX_STEPS_PER_PAD - 1, field=source) + clamp_int(duration, 1, MAX_STEPS_PER_PAD, field=source)
        for entry, path in assignments:
            if not isinstance(entry, dict):
                raise OrchestronCliError("invalid_step_timing", "Timing entries must be objects.", path=path)
            at = timing_integer(entry.get("at_step"), 0, MAX_STEPS_PER_PAD - 1, field=f"{path}.at_step")
            percent = timing_integer(entry.get("timing_offset_percent"), -50, 50, field=f"{path}.timing_offset_percent")
            key = timing_integer(entry["key"], 0, 127, field=f"{path}.key") if "key" in entry else None
            targets = step_timing_targets(track, kind, pad_index, [at], key=key, editing=True, field=path)
            identity = (pad_index, targets[0][0].get("rowId"), at)
            if identity in seen:
                raise OrchestronCliError("duplicate_step_timing", "Timing is assigned more than once to the same step/hit.", path=path)
            seen.add(identity)
            changes.append((targets, percent))
    for targets, percent in changes:
        set_step_timing_targets(track, kind, targets, percent)


def strum_integer(value: Any, low: int, high: int, *, field: str, cli: bool = False) -> int:
    if cli and isinstance(value, str) and re.fullmatch(r"[+-]?\d+", value):
        value = int(value)
    if type(value) is not int or not low <= value <= high:
        raise OrchestronCliError("invalid_step_strum", f"{field} must be an integer from {low} through {high}.",
                                 path=field, retry=["Use whole percentages in 0..100 and an existing zero-based step."])
    return value


def strum_direction(value: Any, *, field: str) -> str:
    if value not in ("off", "up", "down"):
        raise OrchestronCliError("invalid_step_strum", "Strum direction must be off, up or down.", path=field,
                                 retry=["Use up for low-to-high, down for high-to-low, or off to disable strumming."])
    return value


def set_step_strum_targets(track: dict[str, Any], targets: list, values: dict[str, Any]) -> None:
    for metadata, cells, index in targets:
        cells[index] = {**timing_cell(cells[index], "melodic"), **values}
        if metadata["pad"] - 1 == track.get("activePad", 0) and "steps" in track:
            track["steps"] = copy.deepcopy(cells)


def step_strum_result(config: dict[str, Any], track: dict[str, Any], targets: list) -> dict[str, Any]:
    result = step_timing_result(config, track, "melodic", targets)
    step_ms = local_step_milliseconds(config, track)
    for row, (_, cells, index) in zip(result["steps"], targets):
        cell = timing_cell(cells[index], "melodic")
        direction = strum_direction(cell.get("strumDirection", "off"), field="strumDirection")
        spread = strum_integer(cell.get("strumSpreadPercent", 0), 0, 100, field="strumSpreadPercent")
        notes = chord_notes(cell.get("note"), cell.get("chord", "none"))
        row.update(strumDirection=direction, strumSpreadPercent=spread,
                   strumSpreadMilliseconds=round(spread / 100 * step_ms, 6),
                   strumActive=isinstance(notes, list) and direction != "off" and spread > 0 and cell.get("velocity", 100) > 0)
    return result


def apply_score_step_strum(track: dict[str, Any], spec: dict[str, Any], *, field: str) -> None:
    """Resolve explicit and inline assignments before changing generated notes."""
    changes = []
    seen = set()
    names = {"strum_direction", "strum_spread_percent"}
    for definition, pad_index, source in score_pad_sources(spec, field=field):
        entries = definition.get("step_strum", [])
        if not isinstance(entries, list):
            raise OrchestronCliError("invalid_step_strum", "step_strum must be a list.", path=f"{source}.step_strum")
        assignments = [(entry, f"{source}.step_strum[{index}]") for index, entry in enumerate(entries)]
        selected = None if isinstance(definition.get("steps"), (str, list)) else "events" if isinstance(definition.get("events"), list) else "progression"
        for collection in ("events", "progression"):
            cursor = 0
            material = definition.get(collection)
            for index, entry in enumerate(material if isinstance(material, list) else []):
                default_duration = definition.get("length_beats", spec.get("length_beats", 4))
                at = entry.get("at_step", cursor if collection == "progression" else 0) if isinstance(entry, dict) else cursor
                duration = entry.get("duration_steps", default_duration) if isinstance(entry, dict) else default_duration
                if isinstance(entry, dict) and names & entry.keys():
                    path = f"{source}.{collection}[{index}]"
                    if selected != collection:
                        raise OrchestronCliError("unused_event_strum", "Strumming is attached to unused musical material.", path=path)
                    assignments.append(({"at_step": at, **{name: entry[name] for name in names if name in entry}}, path))
                if collection == "progression":
                    cursor = clamp_int(at, 0, MAX_STEPS_PER_PAD - 1, field=source) + clamp_int(duration, 1, MAX_STEPS_PER_PAD, field=source)
        for entry, path in assignments:
            if not isinstance(entry, dict) or set(entry) - (names | {"at_step"}) or not names & entry.keys():
                raise OrchestronCliError("invalid_step_strum",
                                         "Strum entries require at_step and strum_direction and/or strum_spread_percent.", path=path)
            at = strum_integer(entry.get("at_step"), 0, MAX_STEPS_PER_PAD - 1, field=f"{path}.at_step")
            values = {}
            if "strum_direction" in entry:
                values["strumDirection"] = strum_direction(entry["strum_direction"], field=f"{path}.strum_direction")
            if "strum_spread_percent" in entry:
                values["strumSpreadPercent"] = strum_integer(entry["strum_spread_percent"], 0, 100, field=f"{path}.strum_spread_percent")
            targets = step_timing_targets(track, "melodic", pad_index, [at], editing=True, field=path)
            identity = (pad_index, at)
            if identity in seen:
                raise OrchestronCliError("duplicate_step_strum", "Strumming is assigned more than once to the same step.", path=path)
            seen.add(identity)
            changes.append((targets, values))
    for targets, values in changes:
        set_step_strum_targets(track, targets, values)


def ratchet_integer(value: Any, low: int, high: int, *, field: str, cli: bool = False) -> int:
    if cli and isinstance(value, str) and re.fullmatch(r"[+-]?\d+", value):
        value = int(value)
    if type(value) is not int or not low <= value <= high:
        raise OrchestronCliError(
            "invalid_step_ratchets", f"{field} must be an integer from {low} through {high}.", path=field,
            retry=["Use a count in 1..8, final velocity in 0..127, and an existing drum pad/row/step."],
        )
    return value


def set_step_ratchet_targets(targets: list, count: int, end_velocity: int | None, *, keep_ramp: bool = False) -> None:
    for _, cells, index in targets:
        cell = {**timing_cell(cells[index], "drummer"), "ratchets": count}
        if not keep_ramp:
            cell["ratchetEndVelocity"] = end_velocity
        cells[index] = cell


def step_ratchet_result(config: dict[str, Any], track: dict[str, Any], targets: list) -> dict[str, Any]:
    result = step_timing_result(config, track, "drummer", targets)
    for row, (_, cells, index) in zip(result["steps"], targets):
        cell = timing_cell(cells[index], "drummer")
        row["ratchets"] = cell.get("ratchets", 1)
        row["ratchetEndVelocity"] = cell.get("ratchetEndVelocity")
    return result


def apply_score_step_ratchets(track: dict[str, Any], spec: dict[str, Any], *, field: str) -> None:
    """Validate every assignment before applying ratchets to the generated groove."""
    changes = []
    seen = set()
    for definition, pad_index, source in score_pad_sources(spec, field=field):
        entries = definition.get("step_ratchets", [])
        if not isinstance(entries, list):
            raise OrchestronCliError("invalid_step_ratchets", "step_ratchets must be a list.", path=f"{source}.step_ratchets")
        for index, entry in enumerate(entries):
            path = f"{source}.step_ratchets[{index}]"
            if not isinstance(entry, dict) or set(entry) - {"at_step", "key", "ratchets", "ratchet_end_velocity"}:
                raise OrchestronCliError("invalid_step_ratchets",
                                         "Ratchet entries accept at_step, key, ratchets and optional ratchet_end_velocity.", path=path)
            at = ratchet_integer(entry.get("at_step"), 0, MAX_STEPS_PER_PAD - 1, field=f"{path}.at_step")
            key = ratchet_integer(entry.get("key"), 0, 127, field=f"{path}.key")
            count = ratchet_integer(entry.get("ratchets"), 1, 8, field=f"{path}.ratchets")
            end_velocity = entry.get("ratchet_end_velocity")
            if end_velocity is not None:
                end_velocity = ratchet_integer(end_velocity, 0, 127, field=f"{path}.ratchet_end_velocity")
            targets = step_timing_targets(track, "drummer", pad_index, [at], key=key, editing=True, field=path)
            identity = (pad_index, targets[0][0]["rowId"], at)
            if identity in seen:
                raise OrchestronCliError("duplicate_step_ratchets", "Ratchets are assigned more than once to the same hit.", path=path)
            seen.add(identity)
            changes.append((targets, count, end_velocity))
    for targets, count, end_velocity in changes:
        set_step_ratchet_targets(targets, count, end_velocity)


def compile_pad_loop_sequence(track: dict[str, Any]) -> list[int]:
    pattern = track.get("padLoopPattern")
    if isinstance(pattern, dict):
        compiled = compile_pad_loop_items(pattern, pattern.get("rootSequence", []), depth=0)
        if compiled:
            return compiled
    sequence = track.get("padLoopSequence")
    if isinstance(sequence, list) and sequence:
        if len(sequence) > 256:
            raise OrchestronCliError("pad_loop_sequence_too_long", "Expanded sequences may contain at most 256 tokens.")
        return [int(item) for item in sequence if isinstance(item, int)]
    return [int(track.get("activePad", 0))]


def compile_pad_loop_items(pattern: dict[str, Any], items: Any, *, depth: int) -> list[int]:
    if depth > 6 or not isinstance(items, list):
        return []
    groups = {group.get("id"): group.get("sequence", []) for group in pattern.get("groups", []) if isinstance(group, dict)}
    supers = {group.get("id"): group.get("sequence", []) for group in pattern.get("superGroups", []) if isinstance(group, dict)}
    result: list[int] = []
    for item in items:
        if isinstance(item, int):
            result.append(item)
        elif isinstance(item, dict):
            item_type = item.get("type")
            if item_type == "pad":
                result.append(max(0, min(7, int(item.get("padIndex", 0)))))
            elif item_type == "pause":
                result.append(-max(1, min(32, int(item.get("lengthBeats", 1)))))
            elif item_type == "group":
                result.extend(compile_pad_loop_items(pattern, groups.get(item.get("groupId"), []), depth=depth + 1))
            elif item_type == "super":
                result.extend(compile_pad_loop_items(pattern, supers.get(item.get("superGroupId"), []), depth=depth + 1))
        if len(result) > 256:
            raise OrchestronCliError("pad_loop_sequence_too_long", "Expanded sequences may contain at most 256 tokens.")
    return result


def timing_to_runtime(timing: dict[str, Any]) -> dict[str, Any]:
    return {
        "tempo_bpm": int(timing.get("tempoBPM", timing.get("tempo_bpm", 120))),
        "meter_numerator": int(timing.get("meterNumerator", timing.get("meter_numerator", 4))),
        "meter_denominator": int(timing.get("meterDenominator", timing.get("meter_denominator", 4))),
        "steps_per_beat": int(timing.get("stepsPerBeat", timing.get("steps_per_beat", 4))),
        "beat_unit": "meter",
        "beat_rate_numerator": int(timing.get("beatRateNumerator", timing.get("beat_rate_numerator", 1))),
        "beat_rate_denominator": int(timing.get("beatRateDenominator", timing.get("beat_rate_denominator", 1))),
    }


def build_runtime_config(config: dict[str, Any], *, clip_projection: bool = False) -> dict[str, Any]:
    if config.get("sequencer", {}).get("clipArrangement") is not None:
        from orchestron.clip_arrangement import project_clips, attach_schedules
        projected, schedules, end = project_clips(config)
        return attach_schedules(build_runtime_config(projected, clip_projection=True), schedules, end, config)
    from orchestron.song_model import validate_arp_routes
    validate_arp_routes(config.get("sequencer", {}).get("arpeggiators", []))
    sequencer = ensure_sequencer(config)
    timing = sequencer.get("timing") or default_timing()
    score_tracks = [score_track_runtime(track) for track in (sequencer["scoreTracks"] if clip_projection else normalize_score_tracks(sequencer["scoreTracks"], timing))]
    tracks = []
    for track in sequencer.get("tracks", []):
        if not isinstance(track, dict):
            continue
        track_timing = track.get("timing") if isinstance(track.get("timing"), dict) else timing
        pads = []
        for pad_index, pad in enumerate(track.get("pads", [])):
            if not isinstance(pad, dict):
                continue
            steps = []
            for step in pad.get("steps", []):
                if isinstance(step, dict):
                    steps.append(
                        {
                            "note": chord_notes(step.get("note"), str(step.get("chord", "none"))),
                            "hold": bool(step.get("hold", False)),
                            "timing_offset_percent": step.get("timingOffsetPercent", 0),
                            "strum_direction": step.get("strumDirection", "off"),
                            "strum_spread_percent": step.get("strumSpreadPercent", 0),
                            "velocity": max(0, min(127, int(step.get("velocity", 100)))),
                        }
                    )
                else:
                    steps.append(step)
            pads.append(
                {
                    "pad_index": pad_index,
                    "length_beats": int(pad.get("lengthBeats", track.get("lengthBeats", 4))),
                    "scale_root": pad.get("scaleRoot", track.get("scaleRoot", "C")),
                    "scale_type": pad.get("scaleType", track.get("scaleType", "minor")),
                    "mode": pad.get("mode", track.get("mode", "aeolian")),
                    "steps": steps,
                }
            )
        tracks.append(
            {
                "track_id": track.get("id", "voice-1"),
                "midi_channel": int(track.get("midiChannel", 1)),
                "timing": timing_to_runtime(track_timing),
                "scale_root": track.get("scaleRoot", "C"),
                "scale_type": track.get("scaleType", "minor"),
                "mode": track.get("mode", "aeolian"),
                "length_beats": int(track.get("lengthBeats", 4)),
                "velocity": 100,
                "gate_ratio": 0.8,
                "sync_to_track_id": track.get("syncToTrackId"),
                "active_pad": int(track.get("activePad", 0)),
                "queued_pad": track.get("queuedPad"),
                "pad_loop_enabled": bool(track.get("padLoopEnabled", False)),
                "pad_loop_repeat": bool(track.get("padLoopRepeat", True)),
                "pad_loop_sequence": compile_pad_loop_sequence(track),
                "enabled": bool(track.get("enabled", True)),
                "queued_enabled": track.get("queuedEnabled"),
                "pads": pads,
            }
        )
    for drummer in sequencer.get("drummerTracks", []):
        if not isinstance(drummer, dict):
            continue
        drum_timing = drummer.get("timing") if isinstance(drummer.get("timing"), dict) else timing
        rows = [row for row in drummer.get("rows", []) if isinstance(row, dict)]
        for row in rows:
            pads = []
            for pad_index, pad in enumerate(drummer.get("pads", [])):
                if not isinstance(pad, dict):
                    continue
                pad_row = next(
                    (entry for entry in pad.get("rows", []) if isinstance(entry, dict) and entry.get("rowId") == row.get("id")),
                    None,
                )
                steps = []
                for cell in (pad_row or {}).get("steps", []):
                    if isinstance(cell, dict) and cell.get("active"):
                        steps.append({"note": int(row.get("key", 36)), "hold": False, "timing_offset_percent": cell.get("timingOffsetPercent", 0), "ratchets": cell.get("ratchets", 1), "ratchet_end_velocity": cell.get("ratchetEndVelocity"), "velocity": int(cell.get("velocity", 100))})
                    else:
                        steps.append({"note": None, "hold": False, "velocity": 1})
                pads.append({"pad_index": pad_index, "length_beats": int(pad.get("lengthBeats", 4)), "steps": steps})
            tracks.append(
                {
                    "track_id": f"drumrow:{drummer.get('id', 'drum-1')}:{row.get('id', 'row')}",
                    "midi_channel": int(drummer.get("midiChannel", 10)),
                    "timing": timing_to_runtime(drum_timing),
                    "scale_root": "C",
                    "scale_type": "neutral",
                    "mode": "ionian",
                    "length_beats": int(drummer.get("lengthBeats", 4)),
                    "velocity": 100,
                    "gate_ratio": 0.8,
                    "sync_to_track_id": None,
                    "active_pad": int(drummer.get("activePad", 0)),
                    "queued_pad": drummer.get("queuedPad"),
                    "pad_loop_enabled": bool(drummer.get("padLoopEnabled", False)),
                    "pad_loop_repeat": bool(drummer.get("padLoopRepeat", True)),
                    "pad_loop_sequence": compile_pad_loop_sequence(drummer),
                    "enabled": bool(drummer.get("enabled", True)),
                    "queued_enabled": drummer.get("queuedEnabled"),
                    "pads": pads,
                }
            )
    controller_tracks = []
    for ctrl in sequencer.get("controllerSequencers", []):
        if not isinstance(ctrl, dict):
            continue
        ctrl_timing = ctrl.get("timing") if isinstance(ctrl.get("timing"), dict) else timing
        controller_tracks.append(
            {
                "track_id": ctrl.get("id", "cc-seq-1"),
                "controller_number": int(ctrl.get("controllerNumber", 0)),
                **({"automation_target": {"instrument_id": ctrl["automationTarget"]["instrumentId"], "controller_node_ids": ctrl["automationTarget"]["controllerNodeIds"]}} if ctrl.get("automationTarget") else {}),
                "controller_mode": ctrl.get("controllerMode", "curve"),
                "reset_value": ctrl.get("resetValue", 0),
                "gate_percent": ctrl.get("gatePercent", 50),
                "target_channels": normalize_controller_target_channels(ctrl.get("targetChannels")),
                "timing": timing_to_runtime(ctrl_timing),
                "length_beats": int(ctrl.get("lengthBeats", 4)),
                "active_pad": int(ctrl.get("activePad", 0)),
                "queued_pad": ctrl.get("queuedPad"),
                "pad_loop_enabled": bool(ctrl.get("padLoopEnabled", False)),
                "pad_loop_repeat": bool(ctrl.get("padLoopRepeat", True)),
                "pad_loop_sequence": compile_pad_loop_sequence(ctrl),
                "enabled": bool(ctrl.get("enabled", True)),
                "pads": [
                    {
                        "pad_index": index,
                        "length_beats": int(pad.get("lengthBeats", ctrl.get("lengthBeats", 4))),
                        **({"curve_duration_ticks": pad["curveDurationTicks"]} if "curveDurationTicks" in pad else {}),
                        "steps": normalize_controller_steps(pad.get("steps")),
                        "gate_steps": pad.get("gateSteps", []),
                        "keypoints": [
                            {"position": float(point.get("position", 0.0)), "value": int(point.get("value", 0))}
                            for point in pad.get("keypoints", [])
                            if isinstance(point, dict)
                        ],
                    }
                    for index, pad in enumerate(ctrl.get("pads", []))
                    if isinstance(pad, dict)
                ],
            }
        )
    arpeggiators = [arpeggiator_runtime_config(arp, clip_projection) for arp in sequencer.get("arpeggiators", []) if isinstance(arp, dict)]
    if not tracks and not score_tracks and not controller_tracks and not arpeggiators:
        raise OrchestronCliError(
            "runtime_config_empty",
            "Cannot push runtime config: no sequencer, controller, or arpeggiator tracks exist.",
            retry=["Add a melodic, drummer, controller, or arpeggiator device before pushing runtime config."],
        )
    duration_beats = 1
    for device in [*tracks, *score_tracks, *controller_tracks, *arpeggiators]:
        sequence = device["pad_loop_sequence"] or [device["active_pad"]]
        lengths = {pad.get("pad_index", index): pad.get("length_beats", 4) for index, pad in enumerate(device["pads"])}
        local_timing = device.get("timing", {})  # Arpeggiators retain shared quarter beats.
        beat_scale = Fraction(4 * local_timing.get("beat_rate_denominator", 1),
                              local_timing.get("meter_denominator", 4) * local_timing.get("beat_rate_numerator", 1))
        duration_beats = max(duration_beats, beat_scale * sum(lengths.get(token, 4) if token >= 0 else -token for token in sequence))
    end_step = math.ceil(duration_beats * 8)
    return {
        "timing": {
            "tempo_bpm": int(timing.get("tempoBPM", 120)),
            "meter_numerator": int(timing.get("meterNumerator", 4)),
            "meter_denominator": int(timing.get("meterDenominator", 4)),
            "steps_per_beat": 8,
            "beat_unit": "meter",
            "beat_rate_numerator": 1,
            "beat_rate_denominator": 1,
        },
        "step_count": 8,
        "playback_start_step": 0,
        "playback_end_step": end_step,
        "playback_loop": False,
        "tracks": tracks,
        "score_tracks": score_tracks,
        "controller_tracks": controller_tracks,
        "arpeggiators": arpeggiators,
    }


def canonical_runtime_assignments(assignments: Any) -> list[dict[str, Any]]:
    if not isinstance(assignments, list):
        return []
    rows: list[dict[str, Any]] = []
    for assignment in assignments:
        if not isinstance(assignment, dict):
            continue
        routes = normalize_effect_route_rows(assignment.get("effect_routes", assignment.get("effectRoutes")))
        rows.append(
            {
                "id": assignment.get("id"),
                "patch_id": assignment.get("patch_id", assignment.get("patchId")),
                "midi_channel": int(assignment.get("midi_channel", assignment.get("midiChannel", 1))),
                "dx7_banks": assignment.get("dx7_banks", {}),
                "sample_map": sorted((entry["note"], entry.get("asset_id", entry.get("assetId")))
                                     for entry in (assignment.get("sample_map") or {}).get("entries", [])),
                "effect_routes": sorted(
                    (route["sourceId"], route["channel"])
                    for route in routes
                ),
            }
        )
    return sorted(rows, key=lambda row: str(row.get("id", "")))


def runtime_assignments_match(config: dict[str, Any], session_info: dict[str, Any]) -> bool:
    return canonical_runtime_assignments(session_assignments_from_config(config)) == canonical_runtime_assignments(
        session_info.get("instruments")
    ) and ("audioGraph" not in config or config["audioGraph"] == session_info.get("audio_graph"))


def push_mixer(client: ApiClient, session_id: str, config: dict[str, Any]) -> None:
    client.put(f"/sessions/{parse.quote(session_id)}/mixer", mixer_midi.runtime_update(config))


def configure_runtime_if_present(
    client: ApiClient,
    session_id: str,
    config: dict[str, Any],
    *, seed_mixer: bool = True,
) -> dict[str, Any] | None:
    if seed_mixer and "audioGraph" in config:
        push_mixer(client, session_id, config)
    try:
        runtime_config = build_runtime_config(copy.deepcopy(config))
    except OrchestronCliError as exc:
        if exc.code == "runtime_config_empty":
            return None
        raise
    return client.put(f"/sessions/{parse.quote(session_id)}/sequencer/config", runtime_config)


def discard_new_runtime(client: ApiClient, session_id: str) -> None:
    try:
        client.delete(f"/sessions/{parse.quote(session_id)}")
    except OrchestronCliError as exc:
        raise OrchestronCliError(
            "runtime_cleanup_failed", "Could not attach or delete the new runtime.",
            data={"retainedRuntimeId": session_id, "runtimeOwnedByCli": True, "stateChanged": True},
        ) from exc


def save_runtime_attachment(path: Path, session: dict[str, Any], created: dict[str, Any]) -> None:
    session["attachedSessionId"] = str(created["session"]["session_id"])
    session["runtimeGeneration"] = (created["sequencerStatus"] or {}).get("configuration_generation", 0)
    session["runtimeOwnedByCli"] = True
    session["updatedAt"] = now_iso()
    save_edit_session(path, session)


def create_compiled_runtime(
    client: ApiClient,
    config: dict[str, Any],
) -> dict[str, Any]:
    created = client.post("/sessions", session_audio_request(config))
    session_id = str(created["session_id"])
    try:
        sequencer_status = configure_runtime_if_present(client, session_id, config, seed_mixer=False)
        compiled = client.post(f"/sessions/{parse.quote(session_id)}/compile")
    except Exception:
        discard_new_runtime(client, session_id)
        raise
    return {
        "session": created,
        "compiled": compiled,
        "sequencerStatus": sequencer_status,
    }


def validate_edit_session(session: dict[str, Any], client: ApiClient) -> dict[str, Any]:
    config = session.get("config")
    if not isinstance(config, dict):
        raise OrchestronCliError("invalid_edit_session", "Edit session has no valid config object.")
    if config.get("sequencer", {}).get("clipArrangement") is not None:
        from orchestron.song_model import validate
        validate(config)
        return client.post("/performances/validate", {"config": config})
    patches = client.get("/patches")
    normalize_performance_config(config, patches, reconcile_mappings=False)
    instruments = config.get("instruments", [])
    if not isinstance(instruments, list) or not instruments:
        raise OrchestronCliError(
            "performance_has_no_instruments",
            "Performance has no instrument assignments.",
            retry=["Run `orchestron_cli edit add-instrument --patch PATCH --channel 1` before commit."],
            path="config.instruments",
        )
    patch_ids = {patch.get("id") for patch in patches}
    seen_channels: set[int] = set()
    always_on_count = 0
    for index, instrument in enumerate(instruments):
        if not isinstance(instrument, dict):
            raise OrchestronCliError("invalid_instrument", "Instrument entries must be objects.", path=f"config.instruments[{index}]")
        patch_id = instrument.get("patchId")
        if patch_id not in patch_ids:
            raise OrchestronCliError(
                "unknown_patch",
                f"Instrument {index} references unknown patch '{patch_id}'.",
                path=f"config.instruments[{index}].patchId",
                retry=["Import or create the referenced patch, or change the instrument assignment."],
            )
        patch_ref = next((patch for patch in patches if patch.get("id") == patch_id), {})
        definitions = {item["node_id"]: item for item in patch_ref.get("performance_controllers", [])}
        for node_id, value in instrument.get("performanceControllerValues", {}).items():
            try:
                if node_id not in definitions:
                    raise OrchestronCliError("unknown_performance_controller", "Unknown controller node.")
                validate_performance_controller_value(definitions[node_id], value)
            except OrchestronCliError as exc:
                raise OrchestronCliError(
                    exc.code, f"Instrument '{instrument['id']}', controller '{node_id}'. {exc.message}",
                    path=f"config.instruments[{index}].performanceControllerValues.{node_id}",
                ) from exc
        if patch_is_always_on(patch_ref):
            always_on_count += 1
        channel = clamp_int(instrument.get("midiChannel", 1), 0, 16, field=f"config.instruments[{index}].midiChannel")
        if channel > 0 and channel in seen_channels:
            raise OrchestronCliError(
                "duplicate_midi_channel",
                f"MIDI channel {channel} is assigned more than once.",
                path=f"config.instruments[{index}].midiChannel",
                retry=["Use unique MIDI channels 1..16 for instrument assignments."],
            )
        if channel > 0:
            seen_channels.add(channel)
    validation = client.post(
        "/sessions/validate-instruments",
        session_audio_request(config),
    )
    return {
        "valid": True,
        "config_version": config.get("version"),
        "instrument_count": len(instruments),
        "always_on_count": always_on_count,
        "resolved_route_count": len(validation.get("resolved_routes", [])),
        "instruments": validation.get("instruments", []),
        "resolved_routes": validation.get("resolved_routes", []),
    }


def command_health(args: argparse.Namespace, ctx: CliContext) -> None:
    client = ApiClient(ctx.api_url, timeout=ctx.timeout)
    print_payload(client.get("/health"), ctx)


def command_patches_list(args: argparse.Namespace, ctx: CliContext) -> None:
    rows = ApiClient(ctx.api_url, timeout=ctx.timeout).get("/patches")
    print_table(
        rows,
        [("id", "ID"), ("name", "Name"), ("schema_version", "Schema"), ("updated_at", "Updated")],
        ctx,
        detail_columns=[("description", "Description")],
    )


def fetch_patch_by_ref(client: ApiClient, patch_ref: str) -> dict[str, Any]:
    patches = client.get("/patches")
    patch = find_by_id_or_name(patches, patch_ref, kind="patch")
    return client.get(f"/patches/{parse.quote(str(patch['id']))}")


def command_patches_get(args: argparse.Namespace, ctx: CliContext) -> None:
    print_payload(fetch_patch_by_ref(ApiClient(ctx.api_url, timeout=ctx.timeout), args.patch), ctx)


def command_patches_formula_operands(args: argparse.Namespace, ctx: CliContext) -> None:
    print_payload(describe_formula_operands(), ctx)


def command_patches_formulas_list(args: argparse.Namespace, ctx: CliContext) -> None:
    client = ApiClient(ctx.api_url, timeout=ctx.timeout)
    patch = fetch_patch_by_ref(client, args.patch)
    rows = input_formula_rows(require_patch_graph(patch))
    print_table(
        rows,
        [("target", "Target"), ("expression", "Expression"), ("input_count", "Inputs")],
        ctx,
        detail_columns=[("inputs", "Bindings")],
    )


def command_patches_formula_set(args: argparse.Namespace, ctx: CliContext) -> None:
    client = ApiClient(ctx.api_url, timeout=ctx.timeout)
    patch = fetch_patch_by_ref(client, args.patch)
    graph = require_patch_graph(patch)
    target_node_id, target_port_id = parse_target_port_ref(args.target, field="target")
    target_node = patch_node_by_id(graph, target_node_id)
    opcode_name = target_node.get("opcode")
    if not isinstance(opcode_name, str) or not opcode_name.strip():
        raise OrchestronCliError(
            "invalid_patch_graph",
            f"Target node '{target_node_id}' has no valid opcode name.",
            path="graph.nodes",
        )
    opcode_spec = client.get(f"/opcodes/{parse.quote(opcode_name)}")
    next_graph, formula_config = graph_with_input_formula(
        graph,
        target_node_id=target_node_id,
        target_port_id=target_port_id,
        expression=args.expression,
        assignments=args.input or [],
        target_opcode_spec=opcode_spec,
    )
    saved = save_formula_edit(client, patch, next_graph)
    print_payload(
        {
            "action": "set",
            "patchId": saved["id"],
            "patchName": saved["name"],
            "target": f"{target_node_id}.{target_port_id}",
            "targetKey": formula_target_key(target_node_id, target_port_id),
            "expression": formula_config["expression"],
            "inputs": formula_config["inputs"],
        },
        ctx,
    )


def command_patches_formula_clear(args: argparse.Namespace, ctx: CliContext) -> None:
    client = ApiClient(ctx.api_url, timeout=ctx.timeout)
    patch = fetch_patch_by_ref(client, args.patch)
    target_node_id, target_port_id = parse_target_port_ref(args.target, field="target")
    next_graph, existed = graph_without_input_formula(
        require_patch_graph(patch),
        target_node_id=target_node_id,
        target_port_id=target_port_id,
    )
    saved = save_formula_edit(client, patch, next_graph)
    print_payload(
        {
            "action": "clear",
            "patchId": saved["id"],
            "patchName": saved["name"],
            "target": f"{target_node_id}.{target_port_id}",
            "targetKey": formula_target_key(target_node_id, target_port_id),
            "existed": existed,
        },
        ctx,
    )


def import_bundle(args: argparse.Namespace, ctx: CliContext) -> None:
    path = Path(args.file)
    if not path.exists():
        raise OrchestronCliError("bundle_missing", f"Import bundle does not exist: {path}")
    client = ApiClient(ctx.api_url, timeout=ctx.timeout)
    expanded = client.upload_bundle(path)
    patches = client.get("/patches")
    performances = client.get("/performances")
    patch_by_name = {normalize_name_key(str(item.get("name", ""))): item for item in patches}
    perf_by_name = {normalize_name_key(str(item.get("name", ""))): item for item in performances}
    taken_patch_names = set(patch_by_name)
    imported_patches = []
    patch_id_map: dict[str, str] = {}
    if args.include_patches:
        for definition in extract_patch_definitions(expanded):
            name = exported_patch_name(definition)
            existing = patch_by_name.get(normalize_name_key(name))
            action, target_name = conflict_action(
                kind="patch",
                name=name,
                existing=existing,
                on_conflict=args.on_conflict,
                taken=taken_patch_names,
            )
            source_id = definition.get("sourcePatchId")
            if action == "skip":
                if existing and source_id:
                    patch_id_map[str(source_id)] = str(existing["id"])
                imported_patches.append({"sourcePatchId": source_id, "action": "skip", "existingPatchId": existing.get("id") if existing else None})
                continue
            payload = {
                "name": target_name,
                "description": definition.get("description", ""),
                "schema_version": int(definition.get("schema_version", 1)),
                "graph": definition["graph"],
                "is_template": bool(definition.get("isTemplate", definition.get("is_template", False))),
                "always_on": bool(definition.get("alwaysOn", definition.get("always_on", False))),
            }
            if action == "update" and existing:
                saved = client.put(f"/patches/{parse.quote(str(existing['id']))}", payload)
                saved_action = "update"
            else:
                saved = client.post("/patches", payload)
                saved_action = "create"
            if source_id:
                patch_id_map[str(source_id)] = str(saved["id"])
            taken_patch_names.add(normalize_name_key(str(saved["name"])))
            imported_patches.append({"sourcePatchId": source_id, "action": saved_action, "patchId": saved["id"], "name": saved["name"]})
    imported_performance = None
    if args.include_performance and is_performance_export(expanded):
        name = exported_performance_name(expanded)
        existing = perf_by_name.get(normalize_name_key(name))
        action, target_name = conflict_action(
            kind="performance",
            name=name,
            existing=existing,
            on_conflict=args.on_conflict,
            taken=set(perf_by_name),
        )
        if action == "skip":
            imported_performance = {"action": "skip", "existingPerformanceId": existing.get("id") if existing else None}
        else:
            perf = expanded["performance"]
            config = remap_snapshot_patch_ids(copy.deepcopy(perf.get("config", {})), patch_id_map, client.get("/patches"))
            payload = {
                "name": target_name,
                "description": perf.get("description", ""),
                "config": config,
            }
            if action == "update" and existing:
                saved_perf = client.put(f"/performances/{parse.quote(str(existing['id']))}", payload)
                saved_action = "update"
            else:
                saved_perf = client.post("/performances", payload)
                saved_action = "create"
            imported_performance = {"action": saved_action, "performanceId": saved_perf["id"], "name": saved_perf["name"]}
    print_payload({"patches": imported_patches, "performance": imported_performance}, ctx)


def remap_snapshot_patch_ids(config: dict[str, Any], patch_id_map: dict[str, str], patches: list[dict[str, Any]]) -> dict[str, Any]:
    patch_by_name = {normalize_name_key(str(patch.get("name", ""))): patch for patch in patches}
    for instrument in config.get("instruments", []):
        if not isinstance(instrument, dict):
            continue
        source = str(instrument.get("patchId", ""))
        if source in patch_id_map:
            instrument["patchId"] = patch_id_map[source]
            continue
        patch_name = instrument.get("patchName")
        if isinstance(patch_name, str):
            existing = patch_by_name.get(normalize_name_key(patch_name))
            if existing:
                instrument["patchId"] = existing["id"]
    return config


def command_performances_list(args: argparse.Namespace, ctx: CliContext) -> None:
    rows = ApiClient(ctx.api_url, timeout=ctx.timeout).get(project_commands.performance_list_path(args.folder))
    print_table(rows, [("id", "ID"), ("name", "Name"), ("folder", "Folder"), ("updated_at", "Updated")], ctx)


def command_performances_get(args: argparse.Namespace, ctx: CliContext) -> None:
    client = ApiClient(ctx.api_url, timeout=ctx.timeout)
    performances = client.get("/performances")
    perf = find_by_id_or_name(performances, args.performance, kind="performance")
    print_payload(client.get(f"/performances/{parse.quote(str(perf['id']))}"), ctx)


def command_performances_copy(args: argparse.Namespace, ctx: CliContext) -> None:
    client = ApiClient(ctx.api_url, timeout=ctx.timeout)
    performances = client.get("/performances")
    perf = find_by_id_or_name(performances, args.source, kind="performance")
    full = client.get(f"/performances/{parse.quote(str(perf['id']))}")
    payload = {
        "name": args.name,
        "description": args.description if args.description is not None else full.get("description", ""),
        "config": full.get("config", {}),
    }
    saved = client.post("/performances", payload)
    print_payload({"action": "copy", "sourcePerformanceId": full["id"], "performanceId": saved["id"], "name": saved["name"]}, ctx)


def command_edit_begin(args: argparse.Namespace, ctx: CliContext) -> None:
    from orchestron.song_session import backup_draft, protect_draft

    previous = protect_draft(ctx.session_file, replace=getattr(args, "replace", False), api_url=ctx.api_url)
    client = ApiClient(ctx.api_url, timeout=ctx.timeout)
    offline = getattr(args, "offline", False)
    if offline and not args.new:
        raise OrchestronCliError("offline_load", "Offline creation requires --new; saved performances require the backend.")
    folder = getattr(args, "folder", None)
    checkpoint = getattr(args, "version", None)
    if checkpoint and not args.performance:
        raise OrchestronCliError("invalid_edit_begin", "Use --version with --performance.")
    if args.performance and args.new:
        raise OrchestronCliError("invalid_edit_begin", "Use either --performance or --new, not both.")
    if args.performance:
        performances = client.get(project_commands.performance_list_path(folder))
        perf_ref = find_by_id_or_name(performances, args.performance, kind="performance")
        full = client.get(f"/performances/{parse.quote(str(perf_ref['id']))}")
        working_updated_at = full["updated_at"]
        if checkpoint:
            project_id = full["id"]
            selected = project_commands.version_id(client, project_id, checkpoint)
            full = client.post(project_commands.versions_path(project_id) + "/" + parse.quote(selected, safe="") + "/load")
            full["config"]["versionBase"] = {"performanceId": project_id, "id": selected}
        patches = client.get("/patches")
        session = {
            "apiUrl": ctx.api_url,
            "createdAt": now_iso(),
            "updatedAt": now_iso(),
            "performanceId": full["id"],
            "baseUpdatedAt": working_updated_at,
            "folder": full.get("folder", ""),
            "name": full["name"],
            "description": full.get("description", ""),
            "config": normalize_performance_config(copy.deepcopy(full.get("config", {})), patches),
            "attachedSessionId": args.attach_live,
            "runtimeOwnedByCli": False,
            "dirty": bool(checkpoint),
        }
    elif args.new:
        patches = [] if offline else client.get("/patches")
        if not args.name:
            raise OrchestronCliError("missing_name", "`edit begin --new` requires --name.")
        session = {
            "apiUrl": ctx.api_url,
            "createdAt": now_iso(),
            "updatedAt": now_iso(),
            "performanceId": None,
            "folder": folder or "",
            "name": args.name,
            "description": args.description or "",
            "config": normalize_performance_config(empty_performance_config(tempo=args.tempo), patches),
            "attachedSessionId": args.attach_live,
            "runtimeOwnedByCli": False,
            "dirty": True,
        }
    else:
        raise OrchestronCliError("invalid_edit_begin", "Use --performance PERFORMANCE_ID or --new --name NAME.")
    if getattr(args, "arranger", "legacy") == "clips":
        if not args.new:
            raise OrchestronCliError("explicit_migration_required", "Use edit migrate to convert an existing legacy performance.")
        from orchestron.song_model import empty_clip_config
        session["config"] = empty_clip_config(args.tempo)
    if args.attach_live:
        if offline:
            raise OrchestronCliError("offline_runtime", "Attaching a runtime requires the backend.")
        live = client.get(f"/sessions/{parse.quote(args.attach_live, safe='')}/sequencer/config")
        session["runtimeGeneration"] = live["generation"]
    session["editRevision"] = 0
    session["patchCatalog"] = patches
    if previous is not None:
        previous["recoveryFile"] = backup_draft(ctx.session_file)
    save_edit_session(ctx.session_file, session)
    print_payload({"editSessionFile": str(ctx.session_file), "performanceId": session["performanceId"],
                   "name": session["name"], **(previous or {})}, ctx)


def update_session_config(ctx: CliContext, mutator) -> dict[str, Any]:
    session = load_edit_session(ctx.session_file)
    config = session.get("config")
    if not isinstance(config, dict):
        raise OrchestronCliError("invalid_edit_session", "Edit session has no valid config.")
    before = copy.deepcopy(config)
    result = mutator(config)
    normalize_samples(config, enforce_version=False)
    set_authored_version(config)
    if before.get("sequencer", {}).get("clipArrangement") is not None:
        keys = ("tracks", "scoreTracks", "drummerTracks", "controllerSequencers", "arpeggiators")
        if any(before["sequencer"].get(key) != config["sequencer"].get(key) for key in keys):
            raise OrchestronCliError("clip_editor_required", "Edit clip source definitions in the arranger. Legacy pad commands cannot change a clip performance.")
    if config == before:
        return result
    session["config"] = config
    session["editRevision"] = session.get("editRevision", 0) + 1
    session["updatedAt"] = now_iso()
    session["dirty"] = True
    save_edit_session(ctx.session_file, session)
    return result


def command_edit_sequencers_list(args: argparse.Namespace, ctx: CliContext) -> None:
    config = load_edit_session(ctx.session_file).get("config", {})
    if config.get("sequencer", {}).get("clipArrangement") is not None:
        from orchestron.song_inspect import inspect
        print_payload(inspect(config), ctx)
        return
    result = []
    for kind, track in [*note_sequencers(config), *(("score", t) for t in config.get("sequencer", {}).get("scoreTracks", []))]:
        result.append({**summarize_device(track), "type": kind, "activePad": int(track.get("activePad", 0)) + 1,
                       "pads": [{"pad": index + 1, "stepCount": pad.get("stepCount"), "lengthBeats": pad.get("lengthBeats")}
                                for index, pad in enumerate(track.get("pads", []))],
                       "rows": copy.deepcopy(track.get("rows", []))})
    print_payload({"sequencers": result}, ctx)


def command_edit_step_timing(args: argparse.Namespace, ctx: CliContext) -> None:
    editing = args.timing_command != "list"
    pad_index = parse_user_pad_index(args.pad, field="pad")
    steps = [timing_integer(step, 0, MAX_STEPS_PER_PAD - 1, field="step", cli=True) for step in args.step] if args.step else None
    key = timing_integer(args.key, 0, 127, field="key", cli=True) if args.key is not None else None
    percent = timing_integer(args.percent, -50, 50, field="percent", cli=True) if args.timing_command == "set" else 0

    def operation(config: dict[str, Any]) -> dict[str, Any]:
        kind, track = timing_track(config, args.track)
        targets = step_timing_targets(track, kind, pad_index, steps, row_id=args.row, key=key, editing=editing)
        if editing:
            set_step_timing_targets(track, kind, targets, percent)
        return step_timing_result(config, track, kind, targets)

    if editing:
        result = update_session_config(ctx, operation)
    else:
        result = operation(load_edit_session(ctx.session_file).get("config", {}))
    print_payload(result, ctx)


def command_edit_strum(args: argparse.Namespace, ctx: CliContext) -> None:
    editing = args.strum_command != "list"
    pad_index = parse_user_pad_index(args.pad, field="pad")
    steps = [strum_integer(step, 0, MAX_STEPS_PER_PAD - 1, field="step", cli=True) for step in args.step] if args.step else None
    values = {}
    if args.strum_command == "reset":
        values = {"strumDirection": "off", "strumSpreadPercent": 0}
    elif args.strum_command == "set":
        if args.direction is not None:
            values["strumDirection"] = strum_direction(args.direction, field="direction")
        if args.spread is not None:
            values["strumSpreadPercent"] = strum_integer(args.spread, 0, 100, field="spread", cli=True)
        if not values:
            raise OrchestronCliError("missing_strum_setting", "Specify --direction and/or --spread.", path="strum",
                                     retry=["Use --direction up --spread 40, or reset to restore off/0."])

    def operation(config: dict[str, Any]) -> dict[str, Any]:
        kind, track = timing_track(config, args.track)
        if kind != "melodic":
            raise OrchestronCliError("unsupported_strum_track", "Strum commands require a melodic track.", path="track",
                                     retry=["Run `edit sequencers list` and select a melodic track ID."])
        targets = step_timing_targets(track, kind, pad_index, steps, editing=editing, field="step_strum")
        if editing:
            set_step_strum_targets(track, targets, values)
        return step_strum_result(config, track, targets)

    result = update_session_config(ctx, operation) if editing else operation(load_edit_session(ctx.session_file).get("config", {}))
    print_payload(result, ctx)


def command_edit_ratchets(args: argparse.Namespace, ctx: CliContext) -> None:
    editing = args.ratchet_command != "list"
    pad_index = parse_user_pad_index(args.pad, field="pad")
    steps = [ratchet_integer(step, 0, MAX_STEPS_PER_PAD - 1, field="step", cli=True) for step in args.step] if args.step else None
    key = ratchet_integer(args.key, 0, 127, field="key", cli=True) if args.key is not None else None
    count, end_velocity, keep_ramp = 1, None, False
    if args.ratchet_command == "set":
        count = ratchet_integer(args.count, 1, 8, field="count", cli=True)
        if args.end_velocity is not None:
            end_velocity = ratchet_integer(args.end_velocity, 0, 127, field="end_velocity", cli=True)
        keep_ramp = args.end_velocity is None and not args.constant

    def operation(config: dict[str, Any]) -> dict[str, Any]:
        kind, track = timing_track(config, args.track)
        if kind != "drummer":
            raise OrchestronCliError("unsupported_ratchet_track", "Ratchet commands require a drummer track.", path="track",
                                     retry=["Run `edit sequencers list` and select a drummer track ID."])
        targets = step_timing_targets(track, kind, pad_index, steps, row_id=args.row, key=key, editing=editing, field="step_ratchets")
        if editing:
            set_step_ratchet_targets(targets, count, end_velocity, keep_ramp=keep_ramp)
        return step_ratchet_result(config, track, targets)

    result = update_session_config(ctx, operation) if editing else operation(load_edit_session(ctx.session_file).get("config", {}))
    print_payload(result, ctx)


def command_edit_status(args: argparse.Namespace, ctx: CliContext) -> None:
    session = load_edit_session(ctx.session_file)
    project = {"folder": session.get("folder", ""), "versionBase": session.get("config", {}).get("versionBase")}
    if session.get("config", {}).get("sequencer", {}).get("clipArrangement") is not None:
        from orchestron.song_inspect import inspect
        print_payload({**project, "editSessionFile": str(ctx.session_file), "performanceId": session.get("performanceId"),
                       "name": session.get("name"), "dirty": session.get("dirty"), "editRevision": session.get("editRevision", 0),
                       "attachedSessionId": session.get("attachedSessionId"), "runtimeApplied": "unknown",
                       **inspect(session["config"])}, ctx)
        return
    config = session.get("config", {})
    sequencer = ensure_sequencer(config) if isinstance(config, dict) else {}
    print_payload(
        {
            **project,
            "editSessionFile": str(ctx.session_file),
            "performanceId": session.get("performanceId"),
            "name": session.get("name"),
            "dirty": session.get("dirty"),
            "attachedSessionId": session.get("attachedSessionId"),
            "runtimeOwnedByCli": session.get("runtimeOwnedByCli", False),
            "configVersion": config.get("version") if isinstance(config, dict) else None,
            "instruments": len(config.get("instruments", [])) if isinstance(config, dict) else 0,
            "melodicTracks": len(sequencer.get("tracks", [])),
            "scoreTracks": len(sequencer.get("scoreTracks", [])),
            "drummerTracks": len(sequencer.get("drummerTracks", [])),
            "controllerSequencers": len(sequencer.get("controllerSequencers", [])),
            "arpeggiators": len(sequencer.get("arpeggiators", [])),
        },
        ctx,
    )


def command_edit_instruments_list(args: argparse.Namespace, ctx: CliContext) -> None:
    session = load_edit_session(ctx.session_file)
    config = session.get("config")
    if not isinstance(config, dict):
        raise OrchestronCliError("invalid_edit_session", "Edit session has no valid config.")
    patches = ApiClient(ctx.api_url, timeout=ctx.timeout).get("/patches")
    normalize_performance_config(config, patches)
    patches_by_id = {str(patch.get("id")): patch for patch in patches}
    outgoing_counts: dict[str, int] = {}
    incoming_counts: dict[str, int] = {}
    for route in config["audioGraph"]["routes"]:
        incoming_counts[route["targetId"]] = incoming_counts.get(route["targetId"], 0) + 1
        outgoing_counts[route["sourceId"]] = outgoing_counts.get(route["sourceId"], 0) + 1
    rows: list[dict[str, Any]] = []
    for instrument in config_instruments(config):
        binding_id = str(instrument.get("id", ""))
        patch = patches_by_id.get(str(instrument.get("patchId", "")), {})
        rows.append(
            {
                "bindingId": binding_id,
                "patchId": instrument.get("patchId"),
                "patchName": patch.get("name", instrument.get("patchName")),
                "alwaysOn": patch_is_always_on(patch),
                "midiChannel": instrument.get("midiChannel"),
                **({"dx7Banks": instrument["dx7Banks"]} if instrument.get("dx7Banks") else {}),
                **({"sampleMap": instrument["sampleMap"]} if "sampleMap" in instrument else {}),
                "performanceControllers": patch.get("performance_controllers", []),
                "performanceControllerValues": instrument.get("performanceControllerValues", {}),
                "performanceControllerMidiCCs": instrument.get("performanceControllerMidiCCs", {}),
                "gainDb": config["mixer"]["strips"].get(binding_id, {}).get("gainDb", 0),
                "audioInlets": patch_audio_port_names(patch, opcode="inleta"),
                "audioOutlets": patch_audio_port_names(patch, opcode="outleta"),
                "audioOutputs": patch_output_ports(patch),
                "audioInterface": patch.get("audio_interface"),
                "incomingRoutes": incoming_counts.get(binding_id, 0),
                "outgoingRoutes": outgoing_counts.get(binding_id, 0),
            }
        )
    print_table(
        rows,
        [
            ("bindingId", "Binding"),
            ("patchName", "Patch"),
            ("alwaysOn", "Always On"),
            ("midiChannel", "MIDI"),
            ("incomingRoutes", "In"),
            ("outgoingRoutes", "Out"),
        ],
        ctx,
        detail_columns=[("audioInlets", "Audio inlets"), ("audioOutputs", "Audio outputs")],
    )


def performance_controller_midi_ccs(raw: Any) -> dict[str, int]:
    if not isinstance(raw, dict) or any(not isinstance(node, str) or type(cc) is not int or not 1 <= cc <= 50 for node, cc in raw.items()):
        raise OrchestronCliError("invalid_performance_controller", "MIDI CC assignments must be integers from 1 to 50.")
    return dict(raw)


def performance_controller_values(raw: Any) -> dict[str, float]:
    if not isinstance(raw, dict) or any(
        not isinstance(node_id, str) or not node_id.strip() or
        not isinstance(value, (int, float)) or isinstance(value, bool) or not math.isfinite(value)
        for node_id, value in raw.items()
    ):
        raise OrchestronCliError("invalid_performance_controller", "Controller overrides must map node IDs to finite numbers.")
    return dict(raw)


def validate_performance_controller_value(definition: dict[str, Any], value: float) -> None:
    controller_type = definition.get("controller_type", "float")
    if definition.get("error") or not definition["min"] <= value <= definition["max"]:
        raise OrchestronCliError("invalid_performance_controller", "Correct the patch configuration or choose a value within the controller range.")
    if controller_type == "integer" and (value != int(value) or abs(value) > 2**53 - 1):
        raise OrchestronCliError("invalid_performance_controller", "Integer controller values must be safe integers.")
    if controller_type == "bool" and value not in (0, 1):
        raise OrchestronCliError("invalid_performance_controller", "Bool controller values must be 0 or 1.")


def command_edit_performance_controllers(args: argparse.Namespace, ctx: CliContext) -> None:
    patches = ApiClient(ctx.api_url, timeout=ctx.timeout).get("/patches")
    patches_by_id = {patch["id"]: patch for patch in patches}

    def apply(config: dict[str, Any]) -> dict[str, Any]:
        normalize_performance_config(config, patches)
        binding = instrument_by_binding_id(config, args.binding)
        patch = patches_by_id.get(binding["patchId"])
        if patch is None:
            raise OrchestronCliError("unknown_patch", "The rack binding references an unknown patch.")
        definitions = patch.get("performance_controllers", [])
        values = performance_controller_values(binding.get("performanceControllerValues", {}))
        if args.controller_command != "list":
            definition = next((item for item in definitions if item["node_id"] == args.node), None)
            if definition is None and not (args.controller_command == "reset" and args.node in values):
                raise OrchestronCliError("unknown_performance_controller", f"Unknown controller node '{args.node}'.",
                    retry=["Run `edit performance-controllers list --binding BINDING_ID` to discover node IDs."])
            if args.controller_command == "reset":
                values.pop(args.node, None)
            else:
                value = performance_controller_values({args.node: args.value})[args.node]
                validate_performance_controller_value(definition, value)
                values[args.node] = value
            binding["performanceControllerValues"] = values
        return {"bindingId": binding["id"], "performanceControllerValues": values,
                "controllers": [{**item, "value": values.get(item["node_id"], item["default"]),
                                 "overridden": item["node_id"] in values} for item in definitions]}

    result = apply(load_edit_session(ctx.session_file)["config"]) if args.controller_command == "list" else update_session_config(ctx, apply)
    print_payload(result, ctx)


def push_performance_controllers(client: ApiClient, session_id: str, config: dict[str, Any], session_info: dict[str, Any]) -> None:
    active = {item["id"]: item for item in session_info.get("instruments", [])}
    for instrument in config_instruments(config):
        values = performance_controller_values(instrument.get("performanceControllerValues", {}))
        if values != active.get(instrument["id"], {}).get("performance_controller_values", {}):
            client.put(f"/sessions/{parse.quote(session_id, safe='')}/instruments/{parse.quote(instrument['id'], safe='')}/performance-controllers", {"values": values})


def midi_integer(raw: str, field: str, minimum: int, maximum: int) -> int:
    if not re.fullmatch(r"[0-9]{1,3}", raw) or not minimum <= int(raw) <= maximum:
        raise OrchestronCliError("invalid_midi_value", f"{field} must be an integer from {minimum} to {maximum}.", path=field)
    return int(raw)


def command_edit_mixer(args: argparse.Namespace, ctx: CliContext) -> None:
    def apply(config: dict[str, Any]) -> dict[str, Any]:
        # Clip drafts already have stable rack IDs. Leave their shadow pads untouched.
        if config.get("sequencer", {}).get("clipArrangement") is None:
            normalize_performance_config(config, ApiClient(ctx.api_url, timeout=ctx.timeout).get("/patches"))
        mixer = config.setdefault("mixer", {})
        mixer.setdefault("strips", {})
        mixer.setdefault("sends", {})
        if args.mixer_command == "channel":
            channel = midi_integer(args.channel, "midiChannel", 1, 16)
            if channel == mixer_midi.DEFAULT_CHANNEL:
                mixer.pop("midiChannel", None)
            else:
                mixer["midiChannel"] = channel
            return mixer_midi.describe(config)
        send_routes = {r["id"] for r in config["audioGraph"]["routes"] if r["kind"] == "send"}
        if args.mixer_command == "list":
            info = mixer_midi.describe(config)
            return {
                **info,
                "strips": {identity: {**default_mixer_strip(), **mixer["strips"].get(identity, {})}
                           for identity in info["effectiveChannels"]["strips"]},
                "sends": {rid: {"gainDb": None, "tap": "post", **mixer["sends"].get(rid, {})}
                          for rid in sorted(send_routes)},
            }
        changes = {}
        for option, key in (("gain_cc", "gainCC"), ("balance_cc", "balanceCC")):
            raw = getattr(args, option, None)
            if raw is not None:
                changes[key] = None if raw.lower() == "off" else midi_integer(raw, key, 0, 119)
        maximum = 12 if args.mixer_command == "strip" else 6
        if hasattr(args, "gain_db"):
            changes["gainDb"] = mixer_gain(args.gain_db, maximum=maximum)
        if args.mixer_command == "strip":
            if args.binding != MASTER:
                instrument_by_binding_id(config, args.binding)
            if getattr(args, "balance", None) is not None:
                changes["balance"] = mixer_number(args.balance, field="balance", minimum=-1, maximum=1)
            for field in ("mute", "solo"):
                value = getattr(args, field, None)
                if value is not None:
                    if field == "solo" and args.binding == MASTER:
                        raise OrchestronCliError("master_has_no_solo", "Master has gain, balance and mute controls, but no solo control.")
                    if not isinstance(value, bool):
                        raise OrchestronCliError("invalid_mixer_value", f"{field} must be a boolean.")
                    changes[field] = value
            selected = [args.binding]
            section = "strips"
            defaults = default_mixer_strip()
        else:
            selected = list(dict.fromkeys(args.route))
            unknown = set(selected) - send_routes
            if unknown:
                raise OrchestronCliError("unknown_mixer_send", f"Not a send route: {', '.join(sorted(unknown))}.",
                    retry=["Run `edit routes list` and select IDs whose kind is send."])
            if getattr(args, "tap", None) is not None:
                if args.tap not in {"pre", "post"}:
                    raise OrchestronCliError("invalid_mixer_value", "Send tap must be pre or post.")
                changes["tap"] = args.tap
            section = "sends"
            defaults = {"gainDb": None, "tap": "post"}
        if not changes:
            raise OrchestronCliError("missing_mixer_changes", "Supply at least one mixer control to change.")
        for identity in selected:
            state = {**defaults, **mixer[section].get(identity, {}), **changes}
            for key in mixer_midi.CC_FIELDS[section]:
                if state.get(key) is None:
                    state.pop(key, None)
            mixer[section][identity] = state
        return {section: {identity: mixer[section][identity] for identity in selected}, **mixer_midi.describe(config)}

    result = apply(load_edit_session(ctx.session_file)["config"]) if args.mixer_command == "list" else update_session_config(ctx, apply)
    print_payload(result, ctx)


def command_edit_samples(args: argparse.Namespace, ctx: CliContext) -> None:
    session = load_edit_session(ctx.session_file)
    client = ApiClient(ctx.api_url, timeout=max(35.0, ctx.timeout))
    if args.sample_command != "list" and session.get("attachedSessionId"):
        response = client.get(f"/sessions/{parse.quote(session['attachedSessionId'], safe='')}")
        if response.get("state") == "running":
            raise OrchestronCliError("sample_engine_running", "Stop the attached engine before editing sample assignments.")

    def apply(config):
        normalize_samples(config)
        instrument = instrument_by_binding_id(config, args.binding)
        mapping = instrument.get("sampleMap", {"version": 1, "entries": []})
        entries = {row["note"]: row for row in mapping["entries"]}
        assets = config.get("sampleAssets", {})
        if args.sample_command == "list":
            return {"bindingId": args.binding, "entries": [{**entry, "asset": assets[entry["assetId"]]}
                                                             for entry in mapping["entries"]]}
        if args.sample_command == "clear":
            instrument.pop("sampleMap", None)
            return {"bindingId": args.binding, "cleared": True}
        note = args.note
        if not 0 <= note <= 127:
            raise OrchestronCliError("invalid_sample_note", "MIDI note must be between 0 and 127.")
        if args.sample_command == "remove":
            if entries.pop(note, None) is None:
                raise OrchestronCliError("sample_note_not_mapped", f"No sample is mapped to {note}.")
        else:
            if note in entries and not args.replace:
                raise OrchestronCliError("sample_note_occupied", f"Note {note} already has a sample. Pass --replace to replace it.")
            patch = client.get(f"/patches/{parse.quote(instrument['patchId'], safe='')}")
            if patch.get("always_on") or not any(node.get("opcode") == "sample_player"
                                                for node in patch.get("graph", {}).get("nodes", [])):
                raise OrchestronCliError("sample_incompatible", "This rack instrument does not have a MIDI Sample Player.")
            uploaded = client.upload_sample(Path(args.file))
            identity = uploaded["asset_id"]
            config.setdefault("sampleAssets", {})[identity] = uploaded["asset"]
            entries[note] = {"note": note, "assetId": identity}
        instrument["sampleMap"] = {"version": 1, "entries": sorted(entries.values(), key=lambda entry: entry["note"])}
        config["version"] = sample_player.VERSION
        return {"bindingId": args.binding, "mapping": instrument["sampleMap"]}

    result = apply(session["config"]) if args.sample_command == "list" else update_session_config(ctx, apply)
    print_payload(result, ctx)


def command_edit_add_instrument(args: argparse.Namespace, ctx: CliContext) -> None:
    client = ApiClient(ctx.api_url, timeout=ctx.timeout)
    patch_ref = find_by_id_or_name(client.get("/patches"), args.patch, kind="patch")
    is_always_on = patch_is_always_on(patch_ref)

    def mutate(config: dict[str, Any]) -> dict[str, Any]:
        instruments = config.setdefault("instruments", [])
        if is_always_on:
            channel = 0
        elif args.channel is None:
            raise OrchestronCliError(
                "missing_midi_channel",
                "Non-always-on instruments require --channel 1..16.",
                retry=["Pass --channel with a MIDI channel that is not already assigned."],
            )
        else:
            channel = clamp_int(args.channel, 1, 16, field="channel")
        if channel > 0 and any(isinstance(item, dict) and int(item.get("midiChannel", -1)) == channel for item in instruments):
            raise OrchestronCliError(
                "duplicate_midi_channel",
                f"MIDI channel {channel} already has an instrument assignment.",
                retry=["Use a different --channel or remove the existing assignment first."],
            )
        used_ids = {str(item.get("id")) for item in instruments if isinstance(item, dict) and isinstance(item.get("id"), str)}
        id_seed = (
            args.binding_id.strip()
            if isinstance(args.binding_id, str) and args.binding_id.strip()
            else (
                f"instrument-{channel}"
                if channel > 0
                else f"always-on-{normalize_name_key(str(patch_ref['name'])).replace(' ', '-')}"
            )
        )
        if id_seed in {MASTER, "$output"}:
            raise OrchestronCliError("reserved_audio_endpoint", f"'{id_seed}' is an internal endpoint, not a rack binding.")
        if args.binding_id and id_seed in used_ids:
            raise OrchestronCliError(
                "duplicate_instrument_binding",
                f"Rack instrument assignment id '{id_seed}' already exists.",
                retry=["Choose another --binding-id or omit it to generate a unique id."],
            )
        binding_id = id_seed
        suffix = 2
        while binding_id in used_ids:
            binding_id = f"{id_seed}-{suffix}"
            suffix += 1
        binding = {
            "id": binding_id,
            "patchId": patch_ref["id"],
            "patchName": patch_ref["name"],
            "midiChannel": channel,
            "performanceControllerValues": {},
        }
        instruments.append(binding)
        config.setdefault("mixer", {"strips": {}, "sends": {}})["strips"][binding_id] = {"gainDb": 20 * math.log10(clamp_int(args.level, 1, 10, field="level") / 10), "balance": 0, "mute": False, "solo": False}
        return binding

    print_payload(update_session_config(ctx, mutate), ctx)


def command_edit_add_standard_effects(args: argparse.Namespace, ctx: CliContext) -> None:
    client = ApiClient(ctx.api_url, timeout=ctx.timeout)

    def mutate(config: dict[str, Any]) -> dict[str, Any]:
        return ensure_standard_effect_matrix(
            config,
            client,
            reverb_patch_ref=args.reverb_patch,
            compressor_patch_ref=args.compressor_patch,
            speaker_patch_ref=getattr(args, "speaker_patch", None),
            send_gain_db=getattr(args, "send_gain_db", None),
            merge=args.merge,
        )

    print_payload(update_session_config(ctx, mutate), ctx)


def command_edit_routes_list(args: argparse.Namespace, ctx: CliContext) -> None:
    session = load_edit_session(ctx.session_file)
    config = session.get("config")
    if not isinstance(config, dict):
        raise OrchestronCliError("invalid_edit_session", "Edit session has no valid config.")
    client = ApiClient(ctx.api_url, timeout=ctx.timeout)
    patches = client.get("/patches")
    normalize_performance_config(config, patches)
    client.post(
        "/sessions/validate-instruments",
        session_audio_request(config),
    )
    rows = [{**r, "sourceOutlet": r["sourcePort"], "targetInlet": r["targetPort"],
             **({"send": {"gainDb": None, "tap": "post", **config["mixer"]["sends"].get(r["id"], {})}} if r["kind"] == "send" else {})}
            for r in config["audioGraph"]["routes"] if not args.target or args.target == r["targetId"]]
    print_table(
        rows,
        [
            ("id", "Route ID"),
            ("kind", "Kind"),
            ("sourceId", "Source"),
            ("sourceOutlet", "Outlet"),
            ("targetId", "Target"),
            ("targetInlet", "Inlet"),
        ],
        ctx,
        detail_columns=[("sourceStage", "Source stage"), ("targetStage", "Target stage"), ("send", "Send")],
    )


def command_edit_routes_add(args: argparse.Namespace, ctx: CliContext) -> None:
    client = ApiClient(ctx.api_url, timeout=ctx.timeout)
    patches = client.get("/patches")
    patches_by_id = {str(patch.get("id")): patch for patch in patches}

    def mutate(config: dict[str, Any]) -> dict[str, Any]:
        normalize_performance_config(config, patches)
        route = add_effect_route_to_config(
            config,
            patches_by_id,
            source_id=args.source,
            channel=args.outlet,
            target_id=args.target,
            target_port=getattr(args, "inlet", None),
            kind=getattr(args, "kind", "custom"),
        )
        validation = client.post(
            "/sessions/validate-instruments",
            session_audio_request(config),
        )
        target_inlet = next(
            (
                item.get("target_inlet")
                for item in validation.get("resolved_routes", [])
                if isinstance(item, dict)
                and item.get("source_id") == args.source
                and item.get("source_outlet") == args.outlet
                and item.get("target_id") == args.target
                and item.get("target_inlet") == route["targetPort"]
            ),
            None,
        )
        return {**route, "targetId": args.target, "targetInlet": target_inlet}

    print_payload(update_session_config(ctx, mutate), ctx)


def command_edit_routes_remove(args: argparse.Namespace, ctx: CliContext) -> None:
    route_id = getattr(args, "id", None)
    legacy = [getattr(args, name, None) for name in ("source", "outlet", "target")]
    if (route_id and any(legacy)) or (not route_id and not all(legacy)):
        raise OrchestronCliError("invalid_route_selection", "Use either --id ROUTE_ID or all of --source, --outlet and --target.")

    def mutate(config: dict[str, Any]) -> dict[str, Any]:
        if route_id:
            found = any(r["id"] == route_id for r in config.get("audioGraph", {}).get("routes", []))
            if not found:
                raise OrchestronCliError("unknown_route", f"Unknown route ID '{route_id}'.")
            remove_audio_routes(config, {route_id})
            return {"removed": True, "id": route_id}
        changed = remove_effect_route_from_config(
            config,
            source_id=args.source,
            channel=args.outlet,
            target_id=args.target,
        )
        return {
            "removed": changed,
            "sourceId": args.source,
            "channel": args.outlet,
            "targetId": args.target,
        }

    print_payload(update_session_config(ctx, mutate), ctx)


def command_edit_routes_clear(args: argparse.Namespace, ctx: CliContext) -> None:
    def mutate(config: dict[str, Any]) -> dict[str, Any]:
        removed = clear_effect_routes_for_target(config, target_id=args.target)
        return {"targetId": args.target, "removed": removed}

    print_payload(update_session_config(ctx, mutate), ctx)


def pad_loop_args(args: argparse.Namespace) -> tuple[dict[str, Any] | None, bool | None, bool]:
    pattern = parse_pad_loop_pattern_from_cli(
        root_sequence=getattr(args, "pad_loop", None),
        group_assignments=getattr(args, "pad_loop_group", None),
        super_group_assignments=getattr(args, "pad_loop_super_group", None),
    )
    return pattern, getattr(args, "pad_loop_enabled", None), bool(getattr(args, "pad_loop_repeat", False))


def melodic_pad_definitions_from_args(args: argparse.Namespace) -> list[dict[str, Any]]:
    definitions = []
    for index, assignment in enumerate(args.pad_steps or []):
        pad_index, pattern = parse_pad_assignment(assignment, field=f"pad_steps[{index}]")
        definitions.append({"pad_index": pad_index, "steps_pattern": pattern})
    for index, assignment in enumerate(args.pad_grid_pattern or []):
        pad_index, pattern = parse_pad_assignment(assignment, field=f"pad_grid_pattern[{index}]")
        definitions.append({"pad_index": pad_index, "grid_pattern": pattern})
    return definitions


def drummer_pad_definitions_from_args(args: argparse.Namespace) -> list[dict[str, Any]]:
    definitions = []
    for index, assignment in enumerate(args.pad_groove or []):
        pad_index, groove = parse_pad_assignment(assignment, field=f"pad_groove[{index}]")
        definitions.append({"pad_index": pad_index, "groove": groove})
    for index, assignment in enumerate(args.pad_hits or []):
        pad_text, separator, pattern = assignment.partition("=")
        if not separator:
            raise OrchestronCliError("invalid_pad_assignment", "Use PAD=HITS, e.g. '2=36@0:115'.", path=f"pad_hits[{index}]")
        pad_index = parse_user_pad_index(pad_text, field=f"pad_hits[{index}].pad")
        definitions.append({"pad_index": pad_index, "hits": parse_drum_hits(pattern, field=f"pad_hits[{index}]")})
    return definitions


def controller_pad_definitions_from_args(args: argparse.Namespace) -> list[dict[str, Any]]:
    definitions = []
    for index, assignment in enumerate(args.pad_curve or []):
        pad_index, curve = parse_pad_assignment(assignment, field=f"pad_curve[{index}]")
        definitions.append({"pad_index": pad_index, "curve": curve})
    return definitions


def command_edit_add_melodic(args: argparse.Namespace, ctx: CliContext) -> None:
    pad_loop_pattern, pad_loop_enabled, pad_loop_repeat = pad_loop_args(args)

    def mutate(config: dict[str, Any]) -> dict[str, Any]:
        return add_melodic_track_to_config(
            config,
            channel=clamp_int(args.channel, 1, 16, field="channel"),
            name=args.name,
            length_beats=clamp_int(args.length_beats, 1, 16, field="length_beats"),
            scale_root=args.scale_root,
            scale_type=args.scale_type,
            mode=args.mode,
            enabled=args.enabled,
            steps_pattern=args.steps,
            grid_pattern=args.grid_pattern,
            velocity=clamp_int(args.velocity, 1, 127, field="velocity"),
            active_pad=parse_user_pad_index(args.pad, field="pad"),
            pad_definitions=melodic_pad_definitions_from_args(args),
            pad_loop_pattern=pad_loop_pattern,
            pad_loop_enabled=pad_loop_enabled,
            pad_loop_repeat=pad_loop_repeat,
        )

    print_payload(summarize_device(update_session_config(ctx, mutate)), ctx)


def command_edit_add_drummer(args: argparse.Namespace, ctx: CliContext) -> None:
    pad_loop_pattern, pad_loop_enabled, pad_loop_repeat = pad_loop_args(args)

    def mutate(config: dict[str, Any]) -> dict[str, Any]:
        return add_drummer_track_to_config(
            config,
            channel=clamp_int(args.channel, 1, 16, field="channel"),
            name=args.name,
            length_beats=clamp_int(args.length_beats, 1, 16, field="length_beats"),
            groove=args.groove,
            hits=parse_drum_hits(args.hits, field="hits") if args.hits is not None else None,
            enabled=args.enabled,
            active_pad=parse_user_pad_index(args.pad, field="pad"),
            pad_definitions=drummer_pad_definitions_from_args(args),
            pad_loop_pattern=pad_loop_pattern,
            pad_loop_enabled=pad_loop_enabled,
            pad_loop_repeat=pad_loop_repeat,
        )

    print_payload(summarize_device(update_session_config(ctx, mutate)), ctx)


def command_edit_add_score_sequencer(args: argparse.Namespace, ctx: CliContext) -> None:
    source = load_score_spec(Path(args.spec))

    def mutate(config: dict[str, Any]) -> dict[str, Any]:
        sequencer = ensure_sequencer(config)
        tracks = normalize_score_tracks([*sequencer["scoreTracks"], source], sequencer["timing"])
        if len({t["id"] for t in tracks}) != len(tracks):
            raise OrchestronCliError("invalid_score_sequencer", "Score track IDs must be unique.")
        sequencer["scoreTracks"] = tracks
        config["version"] = CURRENT_CONFIG_VERSION
        return tracks[-1]

    print_payload(summarize_device(update_session_config(ctx, mutate)), ctx)


def controller_channels(args: argparse.Namespace) -> list[int] | None:
    return sorted({midi_integer(raw, "channel", 1, 16) for raw in args.channel}) if args.channel else None


def command_edit_add_controller_sequencer(args: argparse.Namespace, ctx: CliContext) -> None:
    pad_loop_pattern, pad_loop_enabled, pad_loop_repeat = pad_loop_args(args)

    def mutate(config: dict[str, Any]) -> dict[str, Any]:
        return add_controller_sequencer_to_config(
            config,
            controller_number=clamp_int(args.cc, 0, 127, field="cc"),
            name=args.name,
            target_channels=controller_channels(args),
            length_beats=clamp_int(args.length_beats, 1, 32, field="length_beats"),
            curve=args.curve,
            enabled=args.enabled,
            active_pad=parse_user_pad_index(args.pad, field="pad"),
            pad_definitions=controller_pad_definitions_from_args(args),
            pad_loop_pattern=pad_loop_pattern,
            pad_loop_enabled=pad_loop_enabled,
            pad_loop_repeat=pad_loop_repeat,
        )

    print_payload(summarize_device(update_session_config(ctx, mutate)), ctx)


def command_edit_add_midi_controller(args: argparse.Namespace, ctx: CliContext) -> None:
    def mutate(config: dict[str, Any]) -> dict[str, Any]:
        return add_midi_controller_to_config(
            config,
            controller_number=clamp_int(args.cc, 0, 127, field="cc"),
            name=args.name,
            target_channels=controller_channels(args),
            value=clamp_int(args.value, 0, 127, field="value"),
            enabled=args.enabled,
        )

    print_payload(summarize_device(update_session_config(ctx, mutate)), ctx)


def command_edit_add_arpeggiator(args: argparse.Namespace, ctx: CliContext) -> None:
    def mutate(config: dict[str, Any]) -> dict[str, Any]:
        return add_arpeggiator_to_config(
            config,
            input_channel=clamp_int(args.input_channel, 1, 16, field="input_channel"),
            target_channel=clamp_int(args.target_channel, 1, 16, field="target_channel"),
            name=args.name,
            pattern=args.pattern,
            rate=args.rate,
            octaves=clamp_int(args.octaves, 1, 4, field="octaves"),
            enabled=args.enabled,
        )

    print_payload(summarize_device(update_session_config(ctx, mutate)), ctx)


def command_edit_apply_score(args: argparse.Namespace, ctx: CliContext) -> None:
    spec = load_score_spec(Path(args.score_spec))

    def mutate(config: dict[str, Any]) -> dict[str, Any]:
        created = apply_score_spec_to_config(config, spec)
        return {"created": [{"id": item.get("id"), "name": item.get("name")} for item in created]}

    print_payload(update_session_config(ctx, mutate), ctx)


def command_edit_validate(args: argparse.Namespace, ctx: CliContext) -> None:
    session = load_edit_session(ctx.session_file)
    if getattr(args, "offline", False):
        from orchestron.song_model import validate
        validate(session["config"])
        print_payload({"valid": None, "stateChanged": False, "validation": {"authored": "passed", "routing": "not_run", "preparation": "not_run"},
                       "summary": "Local authored checks passed. Run edit validate online for authoritative validation."}, ctx)
        return
    client = ApiClient(ctx.api_url, timeout=ctx.timeout)
    session = copy.deepcopy(session)
    result = validate_edit_session(session, client)
    print_payload(result, ctx)


def command_edit_commit(args: argparse.Namespace, ctx: CliContext) -> None:
    session = load_edit_session(ctx.session_file)
    client = ApiClient(ctx.api_url, timeout=ctx.timeout)
    if not args.skip_validate:
        validate_edit_session(session, client)
    config = copy.deepcopy(session["config"])
    normalize_performance_config(config, client.get("/patches"))
    selected_patch_ids = []
    for instrument in config.get("instruments", []):
        if isinstance(instrument, dict) and instrument.get("patchId") and instrument["patchId"] not in selected_patch_ids:
            selected_patch_ids.append(instrument["patchId"])
    selected_patches = []
    for patch_id in selected_patch_ids:
        patch = client.get(f"/patches/{parse.quote(str(patch_id))}")
        selected_patches.append(patch)
    patch_name_by_id = {patch["id"]: patch["name"] for patch in selected_patches}
    for instrument in config.get("instruments", []):
        if isinstance(instrument, dict):
            instrument["patchName"] = patch_name_by_id.get(instrument.get("patchId"), instrument.get("patchName"))
    config["patchDefinitions"] = [
        {
            "sourcePatchId": patch["id"],
            "name": patch["name"],
            "description": patch.get("description", ""),
            "isTemplate": bool(patch.get("is_template", patch.get("isTemplate", False))),
            "alwaysOn": patch_is_always_on(patch),
            "schema_version": patch.get("schema_version", 1),
            "graph": patch["graph"],
        }
        for patch in selected_patches
    ]
    payload = {"name": session["name"], "description": session.get("description", ""), "config": config}
    destination = getattr(args, "folder", None)
    if destination is not None:
        payload["folder"] = destination
    elif not session.get("performanceId") and session.get("folder"):
        payload["folder"] = session["folder"]
    if session.get("performanceId"):
        if config.get("sequencer", {}).get("clipArrangement") is not None:
            capabilities = client.get("/performances/capabilities")
            if capabilities.get("conditionalWrites") != "expected_updated_at":
                raise OrchestronCliError("backend_capability_missing", "This backend does not advertise conditional saves. Update the backend before replacing a saved clip performance.")
        if session.get("baseUpdatedAt"):
            payload["expected_updated_at"] = session["baseUpdatedAt"]
        elif config.get("sequencer", {}).get("clipArrangement") is not None:
            raise OrchestronCliError("missing_save_precondition", "Reopen the saved performance to obtain its conditional-write token.")
        saved = client.put(f"/performances/{parse.quote(str(session['performanceId']))}", payload)
        action = "update"
    else:
        saved = client.post("/performances", payload)
        action = "create"
    session["folder"] = saved.get("folder", payload.get("folder", session.get("folder", "")))
    session["performanceId"] = saved["id"]
    session["baseUpdatedAt"] = saved.get("updated_at")
    session["name"] = saved["name"]
    session["description"] = saved.get("description", "")
    session["config"] = saved["config"]
    session["dirty"] = False
    session["updatedAt"] = now_iso()
    save_edit_session(ctx.session_file, session)
    print_payload({"action": action, "performanceId": saved["id"], "name": saved["name"]}, ctx)


def release_runtime(session, ctx, *, delete):
    runtime = session.get("attachedSessionId")
    owned = session.get("runtimeOwnedByCli") is True
    if delete:
        if not runtime or not owned:
            raise OrchestronCliError("runtime_session_not_owned", "Cleanup requires an attached CLI-owned runtime.",
                                     data={"retainedRuntimeId": runtime})
        try:
            # DELETE cancels preparation, stops the engine and releases the server quota.
            ApiClient(ctx.api_url, timeout=ctx.timeout).delete(f"/sessions/{parse.quote(runtime, safe='')}")
        except OrchestronCliError as exc:
            if (exc.backend or {}).get("status") != 404:
                raise
    return {"retainedRuntimeId": None if delete else runtime,
            "deletedRuntimeId": runtime if delete else None, "runtimeOwnedByCli": owned}


def command_edit_detach_runtime(args: argparse.Namespace, ctx: CliContext) -> None:
    session = load_edit_session(ctx.session_file)
    result = release_runtime(session, ctx, delete=args.delete_runtime)
    for key in ("attachedSessionId", "runtimeGeneration", "audition", "transportStartedEngine", "transportSessionId"):
        session.pop(key, None)
    session.update(runtimeOwnedByCli=False, updatedAt=now_iso())
    save_edit_session(ctx.session_file, session)
    print_payload({"action": "detach-runtime", **result}, ctx)


def command_edit_abort(args: argparse.Namespace, ctx: CliContext) -> None:
    session = load_edit_session(ctx.session_file) if ctx.session_file.exists() else {}
    result = release_runtime(session, ctx, delete=getattr(args, "delete_runtime", False))
    ctx.session_file.unlink(missing_ok=True)
    print_payload({"action": "abort", "editSessionFile": str(ctx.session_file), **result}, ctx)


def check_runtime_replacement(session, target=None):
    previous = session.get("attachedSessionId")
    if previous and session.get("runtimeOwnedByCli") and previous != target:
        raise OrchestronCliError("runtime_already_attached", "The draft already owns a runtime.",
            data={"retainedRuntimeId": previous, "runtimeOwnedByCli": True},
            retry=["Use edit rebuild-runtime, or edit detach-runtime with optional --delete-runtime first."])


def command_edit_create_runtime(args: argparse.Namespace, ctx: CliContext) -> None:
    session = load_edit_session(ctx.session_file)
    check_runtime_replacement(session)
    config = session.get("config")
    if not isinstance(config, dict):
        raise OrchestronCliError("invalid_edit_session", "Edit session has no valid config.")
    client = ApiClient(ctx.api_url, timeout=ctx.timeout)
    validation = validate_edit_session(session, client)
    previous_session_id = session.get("attachedSessionId")
    created = create_compiled_runtime(client, config)
    runtime_session = created["session"]
    session_id = str(runtime_session["session_id"])
    try:
        started = client.post(f"/sessions/{parse.quote(session_id)}/start") if args.start else None
        save_runtime_attachment(ctx.session_file, session, created)
    except Exception:
        discard_new_runtime(client, session_id)
        raise
    print_payload(
        {
            "action": "create-runtime",
            "sessionId": session_id,
            "state": (started or created["compiled"]).get("state"),
            "previousAttachedSessionId": previous_session_id,
            "instrumentCount": validation["instrument_count"],
            "resolvedRouteCount": validation["resolved_route_count"],
            "sequencerConfigured": created["sequencerStatus"] is not None,
        },
        ctx,
    )


def command_edit_rebuild_runtime(args: argparse.Namespace, ctx: CliContext) -> None:
    session = load_edit_session(ctx.session_file)
    config = session.get("config")
    if not isinstance(config, dict):
        raise OrchestronCliError("invalid_edit_session", "Edit session has no valid config.")
    previous_session_id = session.get("attachedSessionId")
    if not isinstance(previous_session_id, str) or not previous_session_id:
        raise OrchestronCliError(
            "runtime_session_missing",
            "No runtime session is attached to this edit session.",
            retry=["Run `orchestron_cli edit create-runtime --start` first."],
        )
    if not session.get("runtimeOwnedByCli", False) and not args.replace_external:
        raise OrchestronCliError(
            "runtime_session_not_owned",
            "The attached runtime session is not marked as CLI-owned.",
            retry=[
                "Run `orchestron_cli edit create-runtime --start` to create a separate CLI-owned session.",
                "Pass --replace-external only if replacing the attached frontend/external session is intentional.",
            ],
        )
    client = ApiClient(ctx.api_url, timeout=ctx.timeout)
    previous_info = client.get(f"/sessions/{parse.quote(previous_session_id)}")
    validation = validate_edit_session(session, client)
    replacement = create_compiled_runtime(client, config)
    replacement_id = str(replacement["session"]["session_id"])
    should_start = args.start if args.start is not None else previous_info.get("state") == "running"
    previous_was_running = previous_info.get("state") == "running"
    try:
        if previous_was_running:
            client.post(f"/sessions/{parse.quote(previous_session_id)}/stop")
        started = client.post(f"/sessions/{parse.quote(replacement_id)}/start") if should_start else None
        save_runtime_attachment(ctx.session_file, session, replacement)
    except Exception:
        try:
            discard_new_runtime(client, replacement_id)
        finally:
            if previous_was_running:
                client.post(f"/sessions/{parse.quote(previous_session_id)}/start")
        raise
    try:
        client.delete(f"/sessions/{parse.quote(previous_session_id)}")
    except OrchestronCliError as exc:
        raise OrchestronCliError(
            "runtime_cleanup_failed", "The replacement is attached. Check the old runtime before retrying cleanup.",
            data={"retainedRuntimeId": previous_session_id, "sessionId": replacement_id, "stateChanged": True},
        ) from exc
    print_payload(
        {
            "action": "rebuild-runtime",
            "replacedSessionId": previous_session_id,
            "sessionId": replacement_id,
            "state": (started or replacement["compiled"]).get("state"),
            "instrumentCount": validation["instrument_count"],
            "resolvedRouteCount": validation["resolved_route_count"],
            "sequencerConfigured": replacement["sequencerStatus"] is not None,
        },
        ctx,
    )


def command_edit_push_runtime(args: argparse.Namespace, ctx: CliContext) -> None:
    session = load_edit_session(ctx.session_file)
    session_id = args.session_id or session.get("attachedSessionId")
    check_runtime_replacement(session, session_id)
    if not session_id:
        raise OrchestronCliError(
            "runtime_session_missing",
            "No runtime session ID supplied or attached to the edit session.",
            retry=["Run `orchestron_cli edit push-runtime --session-id SESSION_ID` or begin with --attach-live SESSION_ID."],
        )
    config = session.get("config")
    if not isinstance(config, dict):
        raise OrchestronCliError("invalid_edit_session", "Edit session has no valid config.")
    client = ApiClient(ctx.api_url, timeout=ctx.timeout)
    validate_edit_session(session, client)
    session_info = client.get(f"/sessions/{parse.quote(str(session_id))}")
    if not runtime_assignments_match(config, session_info):
        raise OrchestronCliError(
            "runtime_instruments_changed",
            "The staged rack assignments or effect routes differ from the attached runtime session.",
            retry=[
                "Run `orchestron_cli edit rebuild-runtime --start` for a CLI-owned session.",
                "Run `orchestron_cli edit create-runtime --start` to leave an external session untouched.",
            ],
        )
    prefix = f"/sessions/{parse.quote(str(session_id), safe='')}"
    current = client.get(prefix + "/sequencer/config")
    expected = session.get("runtimeGeneration") if session_id == session.get("attachedSessionId") else None
    if expected is not None and expected != current["generation"]:
        raise OrchestronCliError("runtime_changed", "The runtime changed after attachment. Reconcile the draft before pushing.",
                                 data={"expectedGeneration": expected, "currentGeneration": current["generation"]})
    try:
        wire = build_runtime_config(copy.deepcopy(config))
    except OrchestronCliError as exc:
        if exc.code != "runtime_config_empty":
            raise
        if current.get("config") is not None or current["generation"] != 0:
            raise OrchestronCliError("runtime_clear_required",
                "An empty draft cannot replace installed music. Stop and rebuild the CLI-owned session, or create a separate rack.")
        wire = None
    coordinated = None
    if wire and config.get("sequencer", {}).get("clipArrangement") is not None:
        from orchestron.song_runtime import coordinated_push
        coordinated = coordinated_push(client, str(session_id), config, expected_generation=expected)
    if coordinated:
        push_mixer(client, str(session_id), config)
        status = coordinated["status"]
        session["runtimeGeneration"] = coordinated["controllerState"]["configuration_generation"]
    else:
        push_performance_controllers(client, str(session_id), config, session_info)
        if "audioGraph" in config:
            push_mixer(client, str(session_id), config)
        status = client.put(prefix + "/sequencer/config", {**wire, "expected_generation": current["generation"]}) if wire else None
        session["runtimeGeneration"] = status.get("configuration_generation") if status else current["generation"]
    if args.session_id and args.session_id != session.get("attachedSessionId"):
        session["attachedSessionId"] = args.session_id
        session["runtimeOwnedByCli"] = False
    session["updatedAt"] = now_iso()
    save_edit_session(ctx.session_file, session)
    print_payload(
        {
            "sessionId": session_id,
            "sequencerConfigured": status is not None,
            "sequencerStatus": status,
        },
        ctx,
    )


def command_sessions_list(args: argparse.Namespace, ctx: CliContext) -> None:
    rows = ApiClient(ctx.api_url, timeout=ctx.timeout).get("/sessions")
    print_table(rows, [("session_id", "Session"), ("state", "State"), ("patch_id", "Patch"), ("midi_input", "MIDI Input")], ctx)


def command_sessions_start(args: argparse.Namespace, ctx: CliContext) -> None:
    client = ApiClient(ctx.api_url, timeout=ctx.timeout)
    print_payload(client.post(f"/sessions/{parse.quote(args.session_id)}/start"), ctx)


def command_sessions_stop(args: argparse.Namespace, ctx: CliContext) -> None:
    client = ApiClient(ctx.api_url, timeout=ctx.timeout)
    print_payload(client.post(f"/sessions/{parse.quote(args.session_id)}/stop"), ctx)


def command_sessions_panic(args: argparse.Namespace, ctx: CliContext) -> None:
    client = ApiClient(ctx.api_url, timeout=ctx.timeout)
    print_payload(client.post(f"/sessions/{parse.quote(args.session_id)}/panic"), ctx)


def command_sessions_midi_event(args: argparse.Namespace, ctx: CliContext) -> None:
    payload: dict[str, Any] = {"type": args.type, "channel": clamp_int(args.channel, 1, 16, field="channel")}
    if args.type in {"note_on", "note_off"}:
        payload["note"] = note_name_to_midi(args.note) if args.note and not args.note.isdigit() else clamp_int(args.note, 0, 127, field="note")
        payload["velocity"] = clamp_int(args.velocity, 0, 127, field="velocity")
    if args.type == "control_change":
        payload["controller"] = clamp_int(args.controller, 0, 127, field="controller")
        payload["value"] = clamp_int(args.value, 0, 127, field="value")
    client = ApiClient(ctx.api_url, timeout=ctx.timeout)
    print_payload(client.post(f"/sessions/{parse.quote(args.session_id)}/midi-event", payload), ctx)


def add_global_options(parser: argparse.ArgumentParser) -> None:
    parser.add_argument("--api-url", default=DEFAULT_API_URL, help=f"Orchestron API base URL. Default: {DEFAULT_API_URL}")
    parser.add_argument("--json", action="store_true", help="Emit machine-readable JSON output.")
    parser.add_argument("--debug", action="store_true", help="Include backend details in structured errors.")
    parser.add_argument("--timeout", type=float, default=20.0, help="Backend request timeout in seconds. Default: 20.")
    parser.add_argument("--session-file", default=str(SESSION_FILE), help=f"Edit-session metadata file. Default: {SESSION_FILE}")


def add_pad_loop_arguments(parser: argparse.ArgumentParser) -> None:
    parser.add_argument("--pad-loop", help="Root pad-loop sequence, for example: '1 2 P4 3' or 'I I P8 II'.")
    parser.add_argument("--pad-loop-group", action="append", default=[], metavar="ID=SEQUENCE", help="Reusable group definition; may repeat. Example: A='1 2 P4 2'.")
    parser.add_argument("--pad-loop-super-group", action="append", default=[], metavar="ID=SEQUENCE", help="Reusable super-group definition; may repeat. Example: I='A B B A'.")
    parser.add_argument("--pad-loop-enabled", action=argparse.BooleanOptionalAction, default=None, help="Enable pad looper. Defaults on when --pad-loop compiles to a sequence.")
    parser.add_argument("--pad-loop-repeat", action=argparse.BooleanOptionalAction, default=False, help="Repeat arrangement sequence. Default: off.")


class StructuredArgumentParser(argparse.ArgumentParser):
    def error(self, message):
        raise OrchestronCliError("invalid_arguments", message, retry=["Run this command with --help for supported arguments."])


def build_parser() -> argparse.ArgumentParser:
    parser = StructuredArgumentParser(
        prog="orchestron_cli",
        description="Backend-only CLI for Orchestron performance creation, editing, import, and live-session control.",
        epilog="Every command supports -h/--help. Start the backend with `make run` before using backend commands.",
    )
    add_global_options(parser)
    sub = parser.add_subparsers(dest="command", required=True)

    health = sub.add_parser("health", help="Check backend connectivity.")
    health.set_defaults(func=command_health)

    patches = sub.add_parser("patches", help="List, inspect, and import instrument patches.")
    patches_sub = patches.add_subparsers(dest="patches_command", required=True)
    patches_list = patches_sub.add_parser("list", help="List available patches/instruments.")
    patches_list.set_defaults(func=command_patches_list)
    patches_get = patches_sub.add_parser("get", help="Get a patch by ID or exact name.")
    patches_get.add_argument("patch", help="Patch ID or exact patch name.")
    patches_get.set_defaults(func=command_patches_get)
    formulas = patches_sub.add_parser("formulas", help="List, set, clear, and inspect opcode input formulas on patch graphs.")
    formulas_sub = formulas.add_subparsers(dest="formulas_command", required=True)
    formula_operands = formulas_sub.add_parser("operands", help="Show supported formula operators, literals, and functions.")
    formula_operands.set_defaults(func=command_patches_formula_operands)
    formula_list = formulas_sub.add_parser("list", help="List configured input formulas for a patch.")
    formula_list.add_argument("patch", help="Patch ID or exact patch name.")
    formula_list.set_defaults(func=command_patches_formulas_list)
    formula_set = formulas_sub.add_parser(
        "set",
        help="Set a formula for a target opcode input, for example --expression '0.1 * in1'.",
    )
    formula_set.add_argument("patch", help="Patch ID or exact patch name.")
    formula_set.add_argument("--target", required=True, help="Target input as NODE.PORT or NODE::PORT, for example filter.xcf.")
    formula_set.add_argument("--expression", required=True, help="Formula using bound inputs, numbers, sr, operators, parentheses, and supported functions.")
    formula_set.add_argument(
        "--input",
        action="append",
        default=[],
        metavar="TOKEN=NODE.PORT",
        help=(
            "Explicit source binding; may repeat. The source must already be connected to --target. "
            "If omitted, current inbound connections are auto-bound as in1, in2, ..."
        ),
    )
    formula_set.set_defaults(func=command_patches_formula_set)
    formula_clear = formulas_sub.add_parser("clear", help="Clear a formula from a target opcode input.")
    formula_clear.add_argument("patch", help="Patch ID or exact patch name.")
    formula_clear.add_argument("--target", required=True, help="Target input as NODE.PORT or NODE::PORT.")
    formula_clear.set_defaults(func=command_patches_formula_clear)
    patches_import = patches_sub.add_parser("import", help="Import patch or performance bundles with GUI-like conflicts.")
    patches_import.add_argument("file", help="Bundle file: .orch.instrument.json, .orch.instrument.zip, .orch.json, or .orch.zip.")
    patches_import.add_argument("--on-conflict", choices=["prompt", "overwrite", "skip", "rename", "fail"], default="prompt", help="Conflict handling. Default: prompt in TTY, error in non-TTY.")
    patches_import.add_argument("--include-performance", action=argparse.BooleanOptionalAction, default=True, help="Import performance payload when the bundle contains one.")
    patches_import.add_argument("--include-patches", action=argparse.BooleanOptionalAction, default=True, help="Import embedded patch definitions.")
    patches_import.set_defaults(func=import_bundle)

    performances = sub.add_parser("performances", help="List, inspect, copy, and import performances.")
    perf_sub = performances.add_subparsers(dest="performances_command", required=True)
    perf_list = perf_sub.add_parser("list", help="List saved performances.")
    perf_list.add_argument("--folder", help="Filter by project folder. Use an empty string for Library root.")
    perf_list.set_defaults(func=command_performances_list)
    perf_get = perf_sub.add_parser("get", help="Get a performance by ID or exact name.")
    perf_get.add_argument("performance", help="Performance ID or exact performance name.")
    perf_get.set_defaults(func=command_performances_get)
    perf_copy = perf_sub.add_parser("copy", help="Copy an existing performance to a new saved performance.")
    perf_copy.add_argument("source", help="Source performance ID or exact name.")
    perf_copy.add_argument("--name", required=True, help="Name for the copied performance.")
    perf_copy.add_argument("--description", default=None, help="Optional description override.")
    perf_copy.set_defaults(func=command_performances_copy)
    perf_import = perf_sub.add_parser("import", help="Import a performance bundle.")
    perf_import.add_argument("file", help="Bundle file: .orch.json or .orch.zip.")
    perf_import.add_argument("--on-conflict", choices=["prompt", "overwrite", "skip", "rename", "fail"], default="prompt")
    perf_import.add_argument("--include-performance", action=argparse.BooleanOptionalAction, default=True)
    perf_import.add_argument("--include-patches", action=argparse.BooleanOptionalAction, default=True)
    perf_import.set_defaults(func=import_bundle)

    edit = sub.add_parser("edit", help="Create and mutate staged performance edit sessions.")
    edit_sub = edit.add_subparsers(dest="edit_command", required=True)
    from orchestron.cli.song_commands import register
    register(sub, edit_sub)
    project_commands.register(perf_sub, edit_sub)
    begin = edit_sub.add_parser("begin", help="Start a staged edit session from a performance or a new draft.")
    begin.add_argument("--replace", action="store_true", help="Back up the existing draft before replacing it. Leave any runtime attached to the backup.")
    begin.add_argument("--performance", help="Existing performance ID or exact name.")
    begin.add_argument("--folder", help="Save folder for new projects or lookup folder for existing projects.")
    begin.add_argument("--version", help="Open this named version or checkpoint ID in the edit session.")
    begin.add_argument("--new", action="store_true", help="Start a new performance draft.")
    begin.add_argument("--name", help="Name for a new draft.")
    begin.add_argument("--description", default="", help="Description for a new draft.")
    begin.add_argument("--tempo", type=int, default=120, help="Initial tempo for --new drafts.")
    begin.add_argument("--attach-live", help="Optional runtime session ID to use for push-runtime.")
    begin.add_argument("--arranger", choices=["legacy", "clips"], default="legacy")
    begin.add_argument("--offline", action="store_true", help="Create a new draft without backend discovery.")
    begin.set_defaults(func=command_edit_begin)
    status = edit_sub.add_parser("status", help="Show the active staged edit session summary.")
    status.set_defaults(func=command_edit_status)
    sequencers = edit_sub.add_parser("sequencers", help="Discover staged melodic/drummer tracks, pads and rows.")
    sequencers_sub = sequencers.add_subparsers(dest="sequencers_command", required=True)
    sequencers_sub.add_parser("list", help="List track IDs, pad lengths and drum row IDs/keys.").set_defaults(func=command_edit_sequencers_list)
    step_timing = edit_sub.add_parser("step-timing", help="Read or edit early/late offsets of individual notes/hits.")
    timing_sub = step_timing.add_subparsers(dest="timing_command", required=True)
    for action in ("list", "set", "reset"):
        timing_parser = timing_sub.add_parser(action, help={"list": "Inspect offsets and tempo-scaled milliseconds.",
                                                          "set": "Set selected steps to a signed percentage.",
                                                          "reset": "Restore selected steps to zero offset."}[action])
        timing_parser.add_argument("--track", required=True, help="Exact melodic/drummer track ID from edit sequencers list.")
        timing_parser.add_argument("--pad", required=True, help="Pattern pad, 1..8 or P1..P8.")
        timing_parser.add_argument("--step", action="append", required=action != "list", help="Zero-based step index; repeat to select several. List defaults to all steps in the pad.")
        drum_selector = timing_parser.add_mutually_exclusive_group()
        drum_selector.add_argument("--row", help="Drum row ID; required for drum edits unless --key is used.")
        drum_selector.add_argument("--key", help="MIDI drum key 0..127, only when it identifies one row.")
        if action == "set":
            timing_parser.add_argument("--percent", required=True, help="Whole percentage of a local step, -50..50; negative is early.")
        timing_parser.set_defaults(func=command_edit_step_timing)
    strum = edit_sub.add_parser("strum", help="Inspect, set or reset melodic chord strumming.")
    strum_sub = strum.add_subparsers(dest="strum_command", required=True)
    for action in ("list", "set", "reset"):
        strum_parser = strum_sub.add_parser(action, help={"list": "Inspect direction, spread, milliseconds and activation.",
                                                        "set": "Set direction and/or spread without changing notes.",
                                                        "reset": "Restore simultaneous chords: off and 0%% spread."}[action])
        strum_parser.add_argument("--track", required=True, help="Exact melodic track ID from edit sequencers list.")
        strum_parser.add_argument("--pad", required=True, help="Pattern pad, 1..8 or P1..P8.")
        strum_parser.add_argument("--step", action="append", required=action != "list", help="Zero-based step index; repeat to select several. List defaults to all visible steps.")
        if action == "set":
            strum_parser.add_argument("--direction", help="off, up (low to high), or down (high to low). Omit to retain the setting.")
            strum_parser.add_argument("--spread", "--spread-percent", help="Integer first-to-last spacing, 0..100%% of one local step. Omit to retain the setting.")
        strum_parser.set_defaults(func=command_edit_strum)
    ratchets = edit_sub.add_parser("ratchets", help="Inspect, set or reset drummer rolls and velocity ramps.")
    ratchet_sub = ratchets.add_subparsers(dest="ratchet_command", required=True)
    for action in ("list", "set", "reset"):
        ratchet_parser = ratchet_sub.add_parser(action, help={"list": "Inspect counts, ramps, velocity and activation.",
                                                            "set": "Set selected drum cells to 1..8 hits.",
                                                            "reset": "Restore one hit with no velocity ramp."}[action])
        ratchet_parser.add_argument("--track", required=True, help="Exact drummer track ID from edit sequencers list.")
        ratchet_parser.add_argument("--pad", required=True, help="Pattern pad, 1..8 or P1..P8.")
        ratchet_parser.add_argument("--step", action="append", required=action != "list", help="Zero-based step index; repeat to select several. List defaults to all steps.")
        selector = ratchet_parser.add_mutually_exclusive_group(required=action != "list")
        selector.add_argument("--row", help="Exact drum row ID.")
        selector.add_argument("--key", help="MIDI drum key 0..127, only when it identifies one row.")
        if action == "set":
            ratchet_parser.add_argument("--count", required=True, help="Hits per local step, 1..8. One hit retains but ignores the ramp.")
            ramp = ratchet_parser.add_mutually_exclusive_group()
            ramp.add_argument("--end-velocity", help="Final velocity, 0..127; zero is silent. Omit to keep the current ramp.")
            ramp.add_argument("--constant", action="store_true", help="Remove the ramp and use the cell velocity for every hit.")
        ratchet_parser.set_defaults(func=command_edit_ratchets)
    instruments = edit_sub.add_parser("instruments", help="Inspect staged rack instrument assignments and audio ports.")
    instruments_sub = instruments.add_subparsers(dest="instruments_command", required=True)
    instruments_list = instruments_sub.add_parser("list", help="List rack binding IDs, patches, channels, and audio ports.")
    instruments_list.set_defaults(func=command_edit_instruments_list)
    samples = edit_sub.add_parser("samples", help="Inspect or change the per-instance Sample Player map.")
    sample_sub = samples.add_subparsers(dest="sample_command", required=True)
    for operation in ("list", "assign", "remove", "clear"):
        command = sample_sub.add_parser(operation)
        command.add_argument("--binding", required=True, help="Exact rack binding ID.")
        if operation in ("assign", "remove"):
            command.add_argument("--note", type=int, required=True, help="MIDI note 0..127.")
        if operation == "assign":
            command.add_argument("--file", required=True, help="Local WAV or MP3 file.")
            command.add_argument("--replace", action="store_true", help="Replace an existing note assignment.")
        command.set_defaults(func=command_edit_samples)
    add_inst = edit_sub.add_parser("add-instrument", help="Add an instrument assignment to the staged performance.")
    add_inst.add_argument("--patch", required=True, help="Patch ID or exact name.")
    add_inst.add_argument("--channel", type=int, help="MIDI channel 1..16. Always-on patches use channel 0.")
    add_inst.add_argument("--level", type=int, default=10, help="Deprecated: converts Level 1..10 to audio gain dB; never scales MIDI velocity.")
    add_inst.add_argument("--binding-id", help="Stable rack binding ID used by effect routes. Generated when omitted.")
    add_inst.set_defaults(func=command_edit_add_instrument)
    perf_controllers = edit_sub.add_parser("performance-controllers", help="List, set or reset per-instance I-rate settings (not MIDI CC).")
    perf_sub = perf_controllers.add_subparsers(dest="controller_command", required=True)
    for operation in ("list", "set", "reset"):
        command = perf_sub.add_parser(operation)
        command.add_argument("--binding", required=True, help="Stable rack binding ID.")
        if operation != "list":
            command.add_argument("--node", required=True, help="Controller node ID from the patch, not its label.")
        if operation == "set":
            command.add_argument("--value", required=True, type=float, help="Finite value within the patch controller range.")
        command.set_defaults(func=command_edit_performance_controllers)
    mixer = edit_sub.add_parser("mixer", help="Inspect and edit staged strip, Master and send controls.")
    mixer_sub = mixer.add_subparsers(dest="mixer_command", required=True)
    mixer_list = mixer_sub.add_parser("list", help="List effective strip and send values, including Master.")
    mixer_list.set_defaults(func=command_edit_mixer)
    channel = mixer_sub.add_parser("channel", help="Set the MIDI channel for Master and independent effects.")
    channel_set = channel.add_subparsers(dest="mixer_operation", required=True).add_parser("set")
    channel_set.add_argument("--channel", required=True, help="Mixer MIDI channel 1..16 (default 16).")
    channel_set.set_defaults(func=command_edit_mixer)
    for section in ("strip", "send"):
        section_parser = mixer_sub.add_parser(section)
        section_sub = section_parser.add_subparsers(dest="mixer_operation", required=True)
        setter = section_sub.add_parser("set", help=f"Change selected {section} controls without resetting other values.")
        setter.add_argument("--gain-cc", metavar="CC|off", help="Assign gain to MIDI CC 0..119 or turn it off.")
        setter.add_argument("--gain-db", default=argparse.SUPPRESS, help="Gain in dB, or 'silence' for exact silence.")
        if section == "strip":
            setter.add_argument("--binding", required=True, help="Rack binding ID or literal '$master'.")
            setter.add_argument("--balance-cc", "--pan-cc", metavar="CC|off", help="Assign pan/balance to MIDI CC 0..119 or turn it off.")
            setter.add_argument("--balance", type=float, help="Pan/balance from -1 to +1.")
            setter.add_argument("--mute", action=argparse.BooleanOptionalAction, default=None)
            setter.add_argument("--solo", action=argparse.BooleanOptionalAction, default=None)
        else:
            setter.add_argument("--route", action="append", required=True, help="Send route ID; repeat for stereo updates.")
            setter.add_argument("--tap", choices=["pre", "post"])
        setter.set_defaults(func=command_edit_mixer)
    routes = edit_sub.add_parser("routes", help="List, add, remove, and clear staged audio routes, including Master.")
    routes_sub = routes.add_subparsers(dest="routes_command", required=True)
    routes_list = routes_sub.add_parser("list", help="List routes with backend-resolved target inlet labels.")
    routes_list.add_argument("--target", help="Optional target binding ID or '$master' filter.")
    routes_list.set_defaults(func=command_edit_routes_list)
    routes_add = routes_sub.add_parser("add", help="Route one exact source output to an effect or Master.")
    routes_add.add_argument("--source", required=True, help="Source rack binding ID.")
    routes_add.add_argument("--outlet", required=True, help="Exact source output, including '$direct.left/right' when present.")
    routes_add.add_argument("--inlet", help="Exact target inlet; required when outlet names do not match.")
    routes_add.add_argument("--target", required=True, help="Target rack binding ID or '$master'.")
    routes_add.add_argument("--kind", choices=["main", "send", "custom"], default="custom", help="Route kind; sends start silent and post-fader. Default: custom.")
    routes_add.set_defaults(func=command_edit_routes_add)
    routes_remove = routes_sub.add_parser("remove", help="Remove one source outlet route from an always-on target.")
    routes_remove.add_argument("--id", help="Remove exactly this route ID, including its send controls.")
    routes_remove.add_argument("--source", help="Source rack binding ID for legacy selection.")
    routes_remove.add_argument("--outlet", help="Exact source output for legacy selection.")
    routes_remove.add_argument("--target", help="Target rack binding ID or '$master' for legacy selection.")
    routes_remove.set_defaults(func=command_edit_routes_remove)
    routes_clear = routes_sub.add_parser("clear", help="Clear all incoming routes from one always-on target.")
    routes_clear.add_argument("--target", required=True, help="Target rack binding ID or '$master'.")
    routes_clear.set_defaults(func=command_edit_routes_clear)
    add_fx = edit_sub.add_parser(
        "add-standard-effects",
        help="Route dry instruments and reverb through a compressor into the built-in Master.",
    )
    add_fx.add_argument("--reverb-patch", default=STANDARD_REVERB_PATCH_NAME, help="Reverb always-on patch ID or exact name.")
    add_fx.add_argument(
        "--compressor-patch",
        default=STANDARD_COMPRESSOR_PATCH_NAME,
        help="Compressor always-on patch ID or exact name.",
    )
    add_fx.add_argument("--speaker-patch", help="Obsolete: rejected; the preset uses the built-in Master.")
    add_fx.add_argument("--send-gain-db", default="silence", help="Initial gain for new reverb sends, or 'silence' (default). Existing sends retain their values.")
    add_fx.add_argument(
        "--merge",
        action="store_true",
        help="Preserve additional custom routes on the reverb and compressor targets.",
    )
    add_fx.set_defaults(func=command_edit_add_standard_effects)
    add_mel = edit_sub.add_parser("add-melodic", help="Add a melodic sequencer with explicit step/chord patterns.")
    add_mel.add_argument("--channel", required=True, type=int, help="MIDI channel 1..16.")
    add_mel.add_argument("--name", help="Track name.")
    add_mel.add_argument("--length-beats", type=int, default=4, help="Pad length, 1..16 meter beats.")
    add_mel.add_argument("--scale-root", default="C", choices=sorted(SCALE_ROOTS.keys()), help="Scale root.")
    add_mel.add_argument("--scale-type", default="minor", choices=sorted(SCALE_TYPES), help="Scale type.")
    add_mel.add_argument("--mode", default="aeolian", choices=sorted(MODE_INTERVALS.keys()), help="Mode.")
    add_mel.add_argument("--velocity", type=int, default=100, help="Default velocity 1..127.")
    add_mel.add_argument("--pad", default="1", help="Pattern pad for --steps/--grid-pattern, 1..8 or P1..P8. Default: 1.")
    add_mel.add_argument("--steps", help="Explicit tokens, for example: s0=C3:min7/4s s4=F3:dom7/4s.")
    add_mel.add_argument("--grid-pattern", help="One token per step; . rest, _ hold, C3:min7 attack.")
    add_mel.add_argument("--pad-steps", action="append", default=[], metavar="PAD=STEPS", help="Additional pad explicit-step pattern; may repeat. Example: 2=s0=F3:min7/4s.")
    add_mel.add_argument("--pad-grid-pattern", action="append", default=[], metavar="PAD=PATTERN", help="Additional pad grid pattern; may repeat. Example: 3='C3 . G3 .'.")
    add_mel.add_argument("--enabled", action=argparse.BooleanOptionalAction, default=True, help="Enable this sequencer track.")
    add_pad_loop_arguments(add_mel)
    add_mel.set_defaults(func=command_edit_add_melodic)
    add_drum = edit_sub.add_parser("add-drummer", help="Add a drummer sequencer with preset grooves or custom hits.")
    add_drum.add_argument("--channel", type=int, default=10, help="MIDI channel 1..16. Default: 10.")
    add_drum.add_argument("--name", help="Track name.")
    add_drum.add_argument("--length-beats", type=int, default=4)
    add_drum.add_argument("--pad", default="1", help="Pattern pad for --groove or --hits, 1..8 or P1..P8. Default: 1.")
    drum_pattern = add_drum.add_mutually_exclusive_group()
    drum_pattern.add_argument("--groove", choices=["backbeat", "four_on_floor", "half_time", "breakbeat", "electro", "sparse"], help="Preset groove; defaults to backbeat when --hits is omitted.")
    drum_pattern.add_argument("--hits", help="Custom hits as space-separated KEY@STEP:VELOCITY; MIDI keys 0..127, steps from 0, velocity 1..127. Empty string creates silence.")
    add_drum.add_argument("--pad-groove", action="append", default=[], metavar="PAD=GROOVE", help="Additional pad groove; may repeat. Example: 2=breakbeat.")
    add_drum.add_argument("--pad-hits", action="append", default=[], metavar="PAD=HITS", help="Additional custom pad; may repeat. Example: '2=36@0:115 38@4:90'.")
    add_drum.add_argument("--enabled", action=argparse.BooleanOptionalAction, default=True)
    add_pad_loop_arguments(add_drum)
    add_drum.set_defaults(func=command_edit_add_drummer)
    add_score = edit_sub.add_parser("add-score-sequencer", help="Add a sparse Score Sequencer from JSON/YAML.")
    add_score.add_argument("--spec", required=True, help="Score track object with pads and tick-based notes (20160 ticks/quarter).")
    add_score.set_defaults(func=command_edit_add_score_sequencer)
    add_cc_seq = edit_sub.add_parser("add-controller-sequencer", help="Add a controller sequencer curve.")
    add_cc_seq.add_argument("--channel", action="append", help="Target MIDI channel 1..16. Repeat for several, omit for all.")
    add_cc_seq.add_argument("--cc", required=True, type=int, help="Controller number 0..127.")
    add_cc_seq.add_argument("--name", help="Track name.")
    add_cc_seq.add_argument("--length-beats", type=int, default=8, help="Curve length, 1..32 meter beats.")
    add_cc_seq.add_argument("--pad", default="1", help="Pattern pad for --curve, 1..8 or P1..P8. Default: 1.")
    add_cc_seq.add_argument("--curve", default="slow_sweep", help="Curve preset or position:value pairs, for example 0:24,0.5:96,1:48.")
    add_cc_seq.add_argument("--pad-curve", action="append", default=[], metavar="PAD=CURVE", help="Additional pad controller curve; may repeat. Example: 2=triangle.")
    add_cc_seq.add_argument("--enabled", action=argparse.BooleanOptionalAction, default=True)
    add_pad_loop_arguments(add_cc_seq)
    add_cc_seq.set_defaults(func=command_edit_add_controller_sequencer)
    add_cc = edit_sub.add_parser("add-midi-controller", help="Add a manual MIDI controller lane.")
    add_cc.add_argument("--channel", action="append", help="Target MIDI channel 1..16. Repeat for several, omit for all.")
    add_cc.add_argument("--cc", required=True, type=int, help="Controller number 0..127.")
    add_cc.add_argument("--name", help="Controller name.")
    add_cc.add_argument("--value", type=int, default=0, help="Initial value 0..127.")
    add_cc.add_argument("--enabled", action=argparse.BooleanOptionalAction, default=True)
    add_cc.set_defaults(func=command_edit_add_midi_controller)
    add_arp = edit_sub.add_parser("add-arpeggiator", help="Add a backend-run arpeggiator.")
    add_arp.add_argument("--input-channel", required=True, type=int, help="Arpeggiator input channel 1..16.")
    add_arp.add_argument("--target-channel", required=True, type=int, help="Target instrument channel 1..16.")
    add_arp.add_argument("--name", help="Arpeggiator name.")
    add_arp.add_argument("--pattern", default="up", choices=sorted(ARPEGGIATOR_PATTERNS))
    add_arp.add_argument("--rate", default="1/16", choices=sorted(ARPEGGIATOR_RATES))
    add_arp.add_argument("--octaves", type=int, default=1)
    add_arp.add_argument("--enabled", action=argparse.BooleanOptionalAction, default=True)
    add_arp.set_defaults(func=command_edit_add_arpeggiator)
    apply_score = edit_sub.add_parser("apply-score", help="Apply a YAML/JSON score spec to the staged performance.")
    apply_score.add_argument("score_spec", help="Path to YAML or JSON score spec.")
    apply_score.set_defaults(func=command_edit_apply_score)
    validate = edit_sub.add_parser("validate", help="Validate staged performance references before commit.")
    validate.add_argument("--offline", action="store_true", help="Local authored checks only; routing/preparation remain not_run.")
    validate.set_defaults(func=command_edit_validate)
    commit = edit_sub.add_parser("commit", help="Commit staged performance to the backend and embed patch definitions.")
    commit.add_argument("--skip-validate", action="store_true", help="Skip reference validation before commit.")
    commit.add_argument("--folder", help="Save or move the project and its version tree to this folder.")
    commit.set_defaults(func=command_edit_commit)
    abort = edit_sub.add_parser("abort", help="Abort the staged edit session and remove the local session file.")
    detach = edit_sub.add_parser("detach-runtime", help="Keep the local draft and detach its current runtime.")
    for operation in (abort, detach):
        operation.add_argument("--delete-runtime", action="store_true", help="Stop and delete the attached CLI-owned runtime.")
    detach.set_defaults(func=command_edit_detach_runtime)
    abort.set_defaults(func=command_edit_abort)
    create_runtime = edit_sub.add_parser(
        "create-runtime",
        help="Create and compile a new CLI-owned runtime session from the staged rack.",
    )
    create_runtime.add_argument(
        "--start",
        action=argparse.BooleanOptionalAction,
        default=False,
        help="Start the new runtime after it compiles. Default: off.",
    )
    create_runtime.set_defaults(func=command_edit_create_runtime)
    rebuild_runtime = edit_sub.add_parser(
        "rebuild-runtime",
        help="Safely replace the attached runtime after rack assignments or routes change.",
    )
    rebuild_runtime.add_argument(
        "--start",
        action=argparse.BooleanOptionalAction,
        default=None,
        help="Start the replacement. Defaults to preserving the old session's running state.",
    )
    rebuild_runtime.add_argument(
        "--replace-external",
        action="store_true",
        help="Allow replacement of an attached session that is not marked CLI-owned.",
    )
    rebuild_runtime.set_defaults(func=command_edit_rebuild_runtime)
    push_runtime = edit_sub.add_parser("push-runtime", help="Push staged controller, mixer and sequencer/arpeggiator settings to a live runtime session.")
    push_runtime.add_argument("--session-id", help="Runtime session ID. Defaults to edit begin --attach-live value.")
    push_runtime.set_defaults(func=command_edit_push_runtime)

    sessions = sub.add_parser("sessions", help="Inspect and control live runtime sessions.")
    sessions_sub = sessions.add_subparsers(dest="sessions_command", required=True)
    sessions_list = sessions_sub.add_parser("list", help="List runtime sessions.")
    sessions_list.set_defaults(func=command_sessions_list)
    sessions_start = sessions_sub.add_parser("start", help="Start a runtime session.")
    sessions_start.add_argument("session_id")
    sessions_start.set_defaults(func=command_sessions_start)
    sessions_stop = sessions_sub.add_parser("stop", help="Stop a runtime session.")
    sessions_stop.add_argument("session_id")
    sessions_stop.set_defaults(func=command_sessions_stop)
    sessions_panic = sessions_sub.add_parser("panic", help="Send panic/all-notes-off to a runtime session.")
    sessions_panic.add_argument("session_id")
    sessions_panic.set_defaults(func=command_sessions_panic)
    midi = sessions_sub.add_parser("midi-event", help="Send a manual MIDI event to a running runtime session.")
    midi.add_argument("session_id")
    midi.add_argument("--type", choices=["note_on", "note_off", "all_notes_off", "control_change"], required=True)
    midi.add_argument("--channel", type=int, default=1)
    midi.add_argument("--note", help="MIDI note number or note name such as C3.")
    midi.add_argument("--velocity", type=int, default=100)
    midi.add_argument("--controller", type=int)
    midi.add_argument("--value", type=int)
    midi.set_defaults(func=command_sessions_midi_event)
    return parser


def main(argv: list[str] | None = None) -> int:
    argv = list(sys.argv[1:] if argv is None else argv)
    ctx = CliContext(
        api_url=DEFAULT_API_URL, json_output="--json" in argv, debug="--debug" in argv,
        timeout=20, session_file=SESSION_FILE,
    )
    from orchestron.song_model import SongError
    from orchestron.song_session import session_lock
    try:
        args = build_parser().parse_args(argv)
        ctx = CliContext(api_url=args.api_url, json_output=args.json, debug=args.debug,
                         timeout=args.timeout, session_file=Path(args.session_file))
        with session_lock(ctx.session_file, api_url=ctx.api_url) if args.command == "edit" else nullcontext():
            args.func(args, ctx)
        return 0
    except Exception as error_value:
        if isinstance(error_value, OrchestronCliError):
            exc = error_value
        elif isinstance(error_value, SongError):
            exc = OrchestronCliError(error_value.code, str(error_value), path=error_value.path, data=error_value.details)
        elif isinstance(error_value, (OSError, ValueError, KeyError, TypeError)):
            exc = OrchestronCliError("invalid_input" if not isinstance(error_value, OSError) else "io_error", str(error_value),
                                     retry=["Check the input file and indicated values, then retry. The staged transaction was not applied."])
        else:
            exc = OrchestronCliError("internal_error", "An unexpected CLI error occurred. Inspect staged and runtime status before retrying.",
                                    data={"exception": type(error_value).__name__}, backend={"detail": str(error_value)} if ctx.debug else None)
        if ctx.json_output:
            print(json.dumps(exc.to_json(debug=ctx.debug), ensure_ascii=True, indent=2), file=sys.stderr)
        else:
            print(f"Error [{exc.code}]: {exc.message}", file=sys.stderr)
            if exc.path:
                print(f"Path: {exc.path}", file=sys.stderr)
            if exc.retry:
                print("Retry:", file=sys.stderr)
                for item in exc.retry:
                    print(f"  - {item}", file=sys.stderr)
            if ctx.debug and exc.backend:
                print("Backend:", json.dumps(exc.backend, ensure_ascii=True, indent=2), file=sys.stderr)
        if exc.code == "invalid_arguments":
            raise SystemExit(2)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
