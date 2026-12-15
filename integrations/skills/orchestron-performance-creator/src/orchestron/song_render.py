"""Render a staged performance with the server's bounded audio worker."""

from contextlib import suppress
from hashlib import sha256
import json
import math
import os
from pathlib import Path
import struct
import time

from .song_export import export_payload, new_output
from .song_model import fail
from .transfers import save_download

FORMATS = ("wav", "aiff", "flac", "mp3")
TERMINAL = {"completed", "failed", "cancelled"}


def save_handle(path, handle):
    # The credential lives only in the explicitly requested private file, never in music or stdout.
    path.parent.mkdir(parents=True, exist_ok=True)
    stream = os.fdopen(os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "w", encoding="utf-8")
    try:
        with stream:
            json.dump(handle, stream)
            stream.flush()
            os.fsync(stream.fileno())
    except BaseException:
        path.unlink(missing_ok=True)
        raise


def read_handle(path, client):
    if path.is_symlink() or path.stat().st_size > 8192:
        fail("Use the original private render job file.", str(path), "invalid_job")
    handle = json.loads(path.read_text(encoding="utf-8"))
    if (not isinstance(handle, dict) or handle.get("schema") != "orchestron.render.v1"
            or not all(isinstance(handle.get(key), str) and handle[key] for key in ("id", "token"))
            or handle.get("options", {}).get("format") not in FORMATS):
        fail("Invalid render job file.", str(path), "invalid_job")
    if handle.get("api") != client.api_url:
        fail("This render belongs to a different API. Select its original --api-url.", str(path), "wrong_server")
    return handle


def forget(path, handle):
    if path and path.is_file() and not path.is_symlink() and json.loads(path.read_text(encoding="utf-8")) == handle:
        path.unlink()


def inspect_audio(path, options, state):
    """The server verifies codecs with ffprobe. Check the received container and WAV frame count here."""
    duration, peak = state["durationSeconds"], state["peak"]
    if not (math.isfinite(duration) and duration > 0 and math.isfinite(peak) and peak >= 0):
        fail("Renderer returned invalid audio measurements.", code="invalid_audio")
    fmt, rate, bits = options["format"], options["sampleRate"], options["bits"]
    info = {"format": fmt, "sampleRate": rate, "channels": 2, "durationSeconds": duration, "sourcePeak": peak}
    if fmt == "mp3":
        info["bitrate"] = options["bitrate"]
    else:
        info["bits"] = bits
    size = path.stat().st_size
    with path.open("rb") as audio:
        header = audio.read(12)
        if size < 32 or not header.startswith({"wav": b"RIFF", "flac": b"fLaC", "aiff": b"FORM", "mp3": b"ID3"}[fmt]):
            fail("Unexpected audio container.", code="invalid_audio")
        if fmt != "wav":
            return info
        if header[8:] != b"WAVE" or int.from_bytes(header[4:8], "little") + 8 != size:
            fail("Incomplete WAV file.", code="invalid_audio")
        frames = round(duration * rate)
        valid_format = valid_data = False
        while len(block := audio.read(8)) == 8:
            kind, length = struct.unpack("<4sI", block)
            end = audio.tell() + length
            if end > size:
                fail("Incomplete WAV chunk.", code="invalid_audio")
            if kind == b"fmt " and length >= 16:
                encoding, channels, frequency, _, alignment, depth = struct.unpack("<HHIIHH", audio.read(16))
                if encoding == 0xFFFE and length >= 40:  # WAVE_FORMAT_EXTENSIBLE
                    audio.read(8)
                    encoding = int.from_bytes(audio.read(2), "little")
                valid_format = (encoding, channels, frequency, alignment, depth) == (
                    3 if bits == 32 else 1, 2, rate, bits // 4, bits)
            if kind == b"data":
                valid_data = length == frames * (bits // 4)
            audio.seek(end + length % 2)
    if not valid_format or not valid_data:
        fail("WAV format or frame count differs from the render request.", code="invalid_audio")
    return {**info, "frames": frames}


def decide(client, handle, normalize):
    client.render_request(handle, "POST", "/continue?normalize=" + str(normalize).lower())


def wait_for_render(client, handle, on_peak):
    decided = False
    while True:
        state = client.render_request(handle)
        if state["status"] in TERMINAL:
            return state
        if state["status"] == "awaiting_confirmation" and not decided:
            if on_peak == "ask":
                return state
            if on_peak == "cancel":
                fail("The measured peak exceeds full scale. Choose --on-peak normalize or continue explicitly.",
                     code="peak_confirmation", peak=state.get("peak"))
            decide(client, handle, on_peak == "normalize")
            decided = True
        time.sleep(.25)


def download(client, handle, state, path):
    if state["status"] != "completed":
        fail("Audio is not ready to download.", code="render_not_ready", status=state["status"])
    return save_download(
        path, lambda output: client.render_request(handle, suffix="/download", output=output),
        validate_audio=lambda temp: inspect_audio(temp, handle["options"], state),
    )


def start(args, ctx, client):
    output = new_output(args.output) if args.output else None
    job = new_output(args.job_file) if args.job_file else None
    if job and args.on_peak != "cancel":
        fail("Use render wait --on-peak for a submitted job.", code="render_options")
    if args.format in {"aiff", "flac"} and args.bits == 32:
        fail("AIFF and FLAC support 16 or 24 bits.", code="render_options")
    if args.format not in client.get("/render-jobs/capabilities")["formats"]:
        fail("Requested format unavailable. Check render capabilities on this server.", code="render_unavailable")
    payload = export_payload(args, ctx, client)
    options = {"format": args.format, "sampleRate": args.sample_rate, "bits": args.bits,
               "bitrate": args.bitrate, "normalize": args.normalize}
    owner = sha256(f"orchestron-cli:{Path.home()}:{client.api_url}".encode()).hexdigest()
    receipt = client.submit_render(payload, options, owner)
    handle = {"schema": "orchestron.render.v1", "api": client.api_url, "options": options,
              "id": receipt["id"], "token": receipt["token"]}
    try:
        if job:
            save_handle(job, handle)
            return {"status": "submitted", "jobFile": str(job)}
        state = wait_for_render(client, handle, args.on_peak)
        if state["status"] != "completed":
            fail(state.get("error", "Renderer cancelled."), code="render_failed", status=state["status"])
        return {**state, **download(client, handle, state, output)}
    except BaseException:
        # No usable handle was handed off. Best effort cancellation also covers Ctrl-C.
        with suppress(Exception):
            client.render_request(handle, "DELETE")
        raise


def manage(args, client):
    if args.action == "capabilities":
        return client.get("/render-jobs/capabilities")
    path = Path(args.job_file).expanduser()
    handle = read_handle(path, client)
    if args.action == "cancel":
        state = client.render_request(handle, "DELETE")
        deadline = time.monotonic() + client.timeout
        while state["status"] not in TERMINAL and time.monotonic() < deadline:
            time.sleep(.1)
            state = client.render_request(handle)
        if state["status"] in {"failed", "cancelled"}:
            forget(path, handle)
        return state
    if args.action == "continue":
        decide(client, handle, args.normalize)
        return {"status": "decision_sent", "normalize": args.normalize}
    state = wait_for_render(client, handle, args.on_peak) if args.action == "wait" else client.render_request(handle)
    if state["status"] in {"failed", "cancelled"}:
        forget(path, handle)
        if args.action != "status":
            fail(state.get("error", "Renderer cancelled."), code="render_failed", status=state["status"])
    if args.action == "download":
        artifact = download(client, handle, state, new_output(args.output))
        forget(path, handle)
        return {**state, **artifact}
    return state


def command(args, ctx):
    from .cli import orchestron_cli as cli

    client = cli.ApiClient(ctx.api_url, timeout=ctx.timeout)
    result = start(args, ctx, client) if args.command == "edit" else manage(args, client)
    cli.print_payload({**result, "authoredStateChanged": False}, ctx)


def register(root, edit):
    render = edit.add_parser("render", help="Render staged music once or submit a job for later download.")
    target = render.add_mutually_exclusive_group(required=True)
    target.add_argument("--output", help="Wait for verified audio and write a new file.")
    target.add_argument("--job-file", help="Submit and save a private job credential for render commands.")
    render.add_argument("--format", choices=FORMATS, default="wav")
    render.add_argument("--sample-rate", type=int, choices=(44100, 48000), default=48000)
    render.add_argument("--bits", type=int, choices=(16, 24, 32), default=24)
    render.add_argument("--bitrate", type=int, choices=(128, 192, 256, 320), default=320)
    render.add_argument("--normalize", action="store_true", help="Always normalize to -1 dBFS.")
    render.add_argument("--on-peak", choices=("normalize", "continue", "cancel"), default="cancel",
                        help="Action for synchronous output requiring a peak decision.")
    # prepare_audio always uses the native MIDI renderer and managed asset layout.
    render.set_defaults(func=command, mode="midi", samples_in_subfolder=None, approximate_controller_curves=None,
                        use_original_controller_curves=None, controller_curve_tolerance=None)
    actions = root.add_parser("render", help="Inspect server formats or manage a submitted render.").add_subparsers(
        dest="action", required=True)
    for action in ("capabilities", "status", "wait", "continue", "cancel", "download"):
        parser = actions.add_parser(action)
        if action != "capabilities":
            parser.add_argument("job_file")
        if action == "continue":
            decision = parser.add_mutually_exclusive_group(required=True)
            decision.add_argument("--normalize", action="store_true")
            decision.add_argument("--allow-clipping", action="store_false", dest="normalize")
        if action == "download":
            parser.add_argument("--output", required=True)
        if action == "wait":
            parser.add_argument("--on-peak", choices=("ask", "normalize", "continue"), default="ask")
        parser.set_defaults(func=command)
