"""Native graph preflight, managed media and targeted FM edits."""

import json
import math
import mimetypes
import os
from pathlib import Path
import re
from urllib import request

from .audio_ports import patch_audio_port_names, patch_output_ports
from .errors import PatchCliError
from .native_graph import native_patch
from .transfers import decode_dx7

LAYOUTS = {"GEN": "gen_nodes", "sfload": "sfload_nodes", "adsyn": "adsyn_nodes"}
EXTENSIONS = {
    "sfload": {".sf2"},
    "GEN": {".wav", ".wave", ".aif", ".aiff", ".aifc", ".flac", ".ogg", ".au", ".caf"},
    "adsyn": {".het", ".hetro"},
}


def upload(args, ctx):
    from . import orchestron_patch_cli as cli

    client = cli.ApiClient(ctx.api_url, timeout=ctx.timeout)
    path, output = Path(args.file).expanduser(), Path(args.out).expanduser()
    kind = next((key for key, suffixes in EXTENSIONS.items() if path.suffix.lower() in suffixes), None)
    if not kind:
        raise PatchCliError("asset_type", "Choose a supported audio file, .sf2 SoundFont or .het analysis.")
    with path.open("rb") as source:
        size = os.fstat(source.fileno()).st_size
        header = source.read(12)
        if not size or (kind == "sfload" and (header[:4] != b"RIFF" or header[8:] != b"sfbk")):
            raise PatchCliError("asset_type", "Empty asset or missing SoundFont header.")
        source.seek(0)
        filename = re.sub(r"[^A-Za-z0-9._-]+", "_", path.name)
        req = request.Request(client._url("/assets/gen-audio"), data=source, method="POST", headers={
            "Content-Length": str(size), "Content-Type": mimetypes.guess_type(filename)[0] or "application/octet-stream",
            "X-File-Name": filename,
        })
        # Reserve the destination before any write to the server.
        with output.open("x", encoding="utf-8") as stream:
            try:
                asset = client._open(req, operation="upload managed media")
            except BaseException:
                stream.close()
                output.unlink(missing_ok=True)
                raise
            receipt = {"format": "orchestron.managed-asset.v1", "api": client.api_url, "opcode": kind, "asset": asset}
            try:
                json.dump(receipt, stream, ensure_ascii=False)
                stream.flush()
                os.fsync(stream.fileno())
            except OSError as exc:
                raise PatchCliError("receipt_failed", "Upload succeeded. Save the returned receipt before attaching it.",
                                    data={"stateChanged": True, "receipt": receipt}) from exc
    cli.print_payload({"stateChanged": True, "path": str(output), "opcode": kind, "asset": asset}, ctx)


def attach(graph, node, path, client):
    receipt = json.loads(path.read_text(encoding="utf-8"))
    opcode = node["opcode"]
    if (not isinstance(receipt, dict) or receipt.get("format") != "orchestron.managed-asset.v1"
            or receipt.get("api") != client.api_url or opcode not in LAYOUTS or receipt.get("opcode") != opcode):
        raise PatchCliError("wrong_asset", "Supply a matching asset receipt from this server.")
    asset = receipt.get("asset")
    if (not isinstance(asset, dict) or not all(isinstance(asset.get(key), str) and asset[key]
            for key in ("asset_id", "original_name", "stored_name", "content_type"))
            or type(asset.get("size_bytes")) is not int or asset["size_bytes"] <= 0
            or not re.fullmatch(r"[a-zA-Z0-9._-]+", asset["stored_name"])
            or Path(asset["stored_name"]).suffix.lower() not in EXTENSIONS[opcode]):
        raise PatchCliError("wrong_asset", "Invalid managed reference. Use the original upload receipt.")
    layout = graph.setdefault("ui_layout", {}).setdefault(LAYOUTS[opcode], {})
    if not isinstance(layout, dict) or not isinstance(layout.get(node["id"], {}), dict):
        raise PatchCliError("invalid_graph", "Invalid managed node configuration.")
    config = layout.setdefault(node["id"], {})
    if opcode == "GEN" and (config.get("routineNumber", config.get("routine_number")) not in (1, -1)
                            or config.get("routineName") or config.get("routine_name")):
        raise PatchCliError("wrong_asset", "Choose an existing GEN01 node.")
    config.pop("sample_path", None)
    config.pop("sample_asset", None)
    config.update(sampleAsset=asset, samplePath="")
    if opcode != "GEN":
        for key in ("filename", "ifilcod"):
            node.get("params", {}).pop(key, None)


def fm6_edit(graph, node, changes):
    data = json.loads(Path(__file__).with_name("fm6.json").read_text(encoding="utf-8"))
    controls = {"ipreset": [0, len(data["presets"]), 0], **data["globals"]}
    fields = {"algorithm": (1, 8, 1), "feedback": (0, 100, 0),
              **{key: (0, 1, 1) for key in data["default"] if key.startswith("weight_")},
              **{f"op{op}_{key}": bounds for key, bounds in data["fields"].items() for op in range(1, 7)}}
    if not isinstance(changes, dict) or not changes or changes.keys() - fields.keys() - controls.keys():
        raise PatchCliError("invalid_fm6", "Supply a nonempty map of FM6 controls or custom voice fields.")
    for key, value in changes.items():
        low, high, _ = (fields | controls)[key]
        whole = key in ("algorithm", "ipreset") or key.endswith("_enabled")
        if (type(value) not in (int, float) or not low <= value <= high or not math.isfinite(value)
                or whole and int(value) != value):
            raise PatchCliError("invalid_fm6", f"Check the FM6 range for {key} ({low}..{high}).")
    node_id = node["id"]
    driven = {edge["to_port_id"] for edge in graph["connections"] if edge["to_node_id"] == node_id}
    formulas = graph.get("ui_layout", {}).get("input_formulas", {})
    driven.update(key for key in controls if f"{node_id}::{key}" in formulas)
    if changes.keys() & driven:
        raise PatchCliError("invalid_fm6", "Edit connected FM6 inputs at their source.")
    params = node.setdefault("params", {})
    if changes.keys() & fields.keys():
        if changes.get("ipreset", 0) != 0:
            raise PatchCliError("invalid_fm6", "Custom operator edits require preset zero.")
        if "ipreset" not in driven:
            preset = next((p for p in data["presets"] if p["id"] == params.get("ipreset")), None)
            if preset:
                params.update(data["default"] | preset["voice"])
            params["ipreset"] = 0
    params.update(changes)


def apply_inputs(graph, args, client):
    nodes = {node["id"]: node for node in graph["nodes"]}
    if args.voice_number is not None and not args.dx7:
        raise PatchCliError("invalid_dx7", "Use --voice-number with --dx7.")
    touched = set()
    for kind, assignments in (("asset", args.asset), ("fm6_voice", args.fm6), ("fm_dx7", [args.dx7] if args.dx7 else [])):
        for assignment in assignments:
            key, _, filename = assignment.partition("=")
            node = nodes.get(key)
            if (not filename or not node or key in touched or
                    (kind != "asset" and node["opcode"] != kind)):
                raise PatchCliError("invalid_node", "Use NODE=FILE once per matching node.")
            touched.add(key)
            path = Path(filename).expanduser()
            if kind == "asset":
                attach(graph, node, path, client)
            elif kind == "fm6_voice":
                fm6_edit(graph, node, json.loads(path.read_text(encoding="utf-8")))
            else:
                _, voices = decode_dx7(client, path)
                number = args.voice_number or 1
                if number > len(voices) or (len(voices) > 1 and args.voice_number is None):
                    raise PatchCliError("invalid_dx7", "Select a voice in this dump with --voice-number.")
                params = node.setdefault("params", {})
                params["voice"] = voices[number - 1]["voice"]
                params.pop("custom_voice", None)


def inputs(parser):
    parser.add_argument("--asset", action="append", default=[], metavar="NODE=RECEIPT",
                        help="Attach a managed GEN01, SoundFont or hetro reference from this server.")
    parser.add_argument("--fm6", action="append", default=[], metavar="NODE=JSON", help="Apply an FM6 parameter map.")
    parser.add_argument("--dx7", metavar="NODE=SYX", help="Load a DX7 voice from SysEx.")
    parser.add_argument("--voice-number", choices=range(1, 33), type=int, help="One-based cartridge voice.")


def validate(args, ctx):
    from . import orchestron_patch_cli as cli

    client = cli.ApiClient(ctx.api_url, timeout=ctx.timeout)
    patch = native_patch(cli.load_spec(Path(args.file)))
    apply_inputs(patch["graph"], args, client)
    artifact = cli.compile_payload_preflight(client, patch)
    cli.print_payload({"stateChanged": False, "name": patch["name"], "instrumentType": patch["instrument_type"],
                       "schemaVersion": patch["schema_version"], "diagnostics": artifact["diagnostics"],
                       "inputs": patch_audio_port_names(patch, opcode="inleta"), "outputs": patch_output_ports(patch),
                       "nodes": len(patch["graph"]["nodes"])}, ctx)


def register(sub, graph_sub):
    assets = sub.add_parser("asset", help="Manage graph media. Use Performance Creator for rack sample maps.")
    put = assets.add_subparsers(dest="asset_command", required=True).add_parser("upload")
    put.add_argument("file")
    put.add_argument("--out", required=True, help="New receipt for --asset NODE=RECEIPT.")
    put.set_defaults(func=upload)
    check = graph_sub.add_parser("validate", help="Compile an entire native graph against the server's catalog.")
    check.add_argument("file", help="Native instrument definition or full API document.")
    inputs(check)
    check.set_defaults(func=validate)
